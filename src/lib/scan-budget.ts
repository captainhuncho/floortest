import "server-only";
import crypto from "node:crypto";
import { now, q } from "./db";
import { recordIncident } from "./incidents";

/**
 * A daily guard on virus scans per sender (audit, 29 Oct; retuned 13 Dec for the always-on scanner, board #551).
 *
 * The scanner now runs all the time on its own server (scanner-vps, the Forza VPS), so a scan costs nothing extra and
 * the platform has no daily cap any more: no upload is held because "everyone's budget" ran out. What stays is an abuse
 * guard per sender: one mailbox (or, for uploads without a sender email, one desk) can have so many files scanned a day.
 *
 * Every scan is charged here before it is sent:
 *
 *   all        the platform's row: wake-ups and minutes are still counted (ops can see how busy a day was), never capped
 *   sender     the sender's row: its `wakes` column counts scans (one per charge), capped at the guard below
 *
 * Over the guard, nothing is sent to the scanner: the upload is held (never accepted unscanned), the sender is told it
 * waits for tomorrow's check (UPLOAD_HELD_BUDGET), and the held-uploads job tries it again the next day (days are UTC).
 * Ops gets one incident per sender per day. The owner can change the guard with the env settings below; a budget hold
 * still runs out after HELD_TTL.
 *
 * Refunds (refundScanner, owner 8 Dec): an outage mustn't use up the budgets and turn scanner holds into budget holds
 * that run out. A scan whose upload ends up a scanner hold is handed back: the scanner never answered (asleep past the
 * wait, down, timing out, 503), answered without a verdict (a 5xx, a 400 including "Bad key", no verdict), or said the
 * scan failed for a reason that isn't the file (AccessDenied, clamd down: src/lib/scan.ts). Only a verdict, or "this
 * file is missing" (a file hold), stays charged. The held-uploads batch hands back its wake-up unless a
 * file in that run got such an answer. A refund never takes a budget below zero, and moves "awake until" back only if
 * no later charge has moved it since.
 */
export const SCANNER_AWAKE_MS = 10 * 60_000;
const DAY_MS = 86_400_000;

const limit = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
/**
 * The day's guard, read on each charge so a changed setting applies at once (proposed 13 Dec, the owner decides):
 * 100 scans a day for one sender's mailbox (an album, its versions and resends fit with room to spare), 300 for one
 * desk's own uploads without a sender email (stems and Projects files come in packs).
 */
export const scanBudget = () => ({
  senderScans: limit("SCAN_BUDGET_SENDER_SCANS", 100),
  deskScans: limit("SCAN_BUDGET_DESK_SCANS", 300),
});

/**
 * One budget per mailbox: case and "+tag" variants of an address share it. Kept as a hash, so the table holds no email.
 * Uploads without an email (a stem whose track has no sender) are charged to their desk.
 */
export function senderScope(email: string | null | undefined, receiverId: number) {
  const e = email?.trim().toLowerCase();
  if (!e?.includes("@")) return `desk:${receiverId}`;
  const at = e.lastIndexOf("@");
  const mailbox = `${e.slice(0, at).split("+")[0]}${e.slice(at)}`;
  return `sender:${crypto.createHash("sha256").update(mailbox).digest("base64url")}`;
}

type Row = { wakes: number; awake_ms: number; awake_until: number; spent_at: number | null };
/** What a charge added, so it can be handed back if the scanner never answered. */
type Refund = { day: string; scope: string; wake: number; adds: number; until: number; prevUntil: number; scans: number };
/** `scope` "all" is no longer returned (no platform cap since 13 Dec); kept so older held rows still read. */
export type ScanCharge = { ok: true; refund?: Refund } | { ok: false; scope: "all" | "sender" };

/**
 * Charges one scanner call to the platform (counted, never capped) and to `scope` (from senderScope), or refuses it
 * when that sender's or desk's guard is used up. Both rows are locked, so calls at the same moment can't overshoot.
 * `scan: false` is a wake-up only (the held-uploads batch): counted for the platform, not a scan for the sender, and
 * never refused (each file it then scans is charged as a scan).
 */
export async function chargeScanner(scope: string, at = now(), { scan = true } = {}): Promise<ScanCharge> {
  // No scanner configured (a preview or a local copy): nothing is sent, so nothing is charged.
  if (!process.env.SCAN_URL?.trim()) return { ok: true };
  const day = new Date(at).toISOString().slice(0, 10);
  const lim = scanBudget();
  const result = await q.tx(async (db) => {
    await db.run("INSERT INTO scanner_budget (day, scope) VALUES (?, 'all'), (?, ?) ON CONFLICT (day, scope) DO NOTHING", day, day, scope);
    const get = (s: string) => db.get<Row>("SELECT wakes, awake_ms, awake_until, spent_at FROM scanner_budget WHERE day = ? AND scope = ? FOR UPDATE", day, s);
    const all = (await get("all"))!;
    const mine = (await get(scope))!;
    const until = Number(all.awake_until);
    const wake = until <= at ? 1 : 0;
    // Only the minutes this call adds: the scanner may already be running from an earlier charge.
    const adds = at + SCANNER_AWAKE_MS - Math.max(until, at);
    // The sender's row counts scans in its `wakes` column: one per charge, whether or not the scanner was asleep.
    const cap = scope.startsWith("desk:") ? lim.deskScans : lim.senderScans;
    if (scan && Number(mine.wakes) + 1 > cap) {
      await db.run("UPDATE scanner_budget SET spent_at = ? WHERE day = ? AND scope = ? AND spent_at IS NULL", at, day, scope);
      return { ok: false as const, scope: "sender" as const, first: mine.spent_at == null };
    }
    await db.run("UPDATE scanner_budget SET wakes = wakes + ?, awake_ms = awake_ms + ?, awake_until = ? WHERE day = ? AND scope = 'all'", wake, adds, at + SCANNER_AWAKE_MS, day);
    const scans = scan ? 1 : 0;
    await db.run("UPDATE scanner_budget SET wakes = wakes + ?, awake_ms = awake_ms + ? WHERE day = ? AND scope = ?", scans, adds, day, scope);
    return { ok: true as const, wake, refund: { day, scope, wake, adds, until: at + SCANNER_AWAKE_MS, prevUntil: until, scans } };
  });
  // Days before last week are no longer needed: cleared as each wake-up is charged.
  if (result.ok && result.wake) await q.run("DELETE FROM scanner_budget WHERE day < ?", new Date(at - 7 * DAY_MS).toISOString().slice(0, 10));
  if (result.ok) return { ok: true, refund: result.refund };
  if (result.first) {
    const desk = scope.startsWith("desk:");
    await recordIncident(
      "upload_failed",
      "One sender used up their daily virus-check budget; their uploads are held until tomorrow",
      `${desk ? `${lim.deskScans} scans a day per desk` : `${lim.senderScans} scans a day per sender`} (${scope.slice(0, 20)}). Raise SCAN_BUDGET_${desk ? "DESK" : "SENDER"}_SCANS to let more through today.`,
      "scanner budget",
      { urgent: false },
    );
  }
  return { ok: false, scope: result.scope };
}

/**
 * Hands back a charge the scanner never answered (see above): the wake-up and minutes leave both budgets, and the
 * platform's "awake until" goes back to what it was if no later charge has moved it since.
 */
export async function refundScanner(charge: ScanCharge | null | undefined) {
  if (!charge?.ok || !charge.refund) return;
  const r = charge.refund;
  await q.tx(async (db) => {
    await db.run(
      "UPDATE scanner_budget SET wakes = GREATEST(wakes - ?, 0), awake_ms = GREATEST(awake_ms - ?, 0), awake_until = CASE WHEN awake_until = ? THEN ? ELSE awake_until END WHERE day = ? AND scope = 'all'",
      r.wake, r.adds, r.until, r.prevUntil, r.day,
    );
    // The sender's row counted this as one scan (none for a wake-up only).
    await db.run("UPDATE scanner_budget SET wakes = GREATEST(wakes - ?, 0), awake_ms = GREATEST(awake_ms - ?, 0) WHERE day = ? AND scope = ?", r.scans ?? 1, r.adds, r.day, r.scope);
  });
}

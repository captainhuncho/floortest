import "server-only";
import { oneLine } from "./clean-text";
import { discardUpload } from "@/lib/deletion";
import { now, q, USER_COLUMNS, type User } from "./db";
import { BEING_SAVED, CLAIM_MS, completeUpload, HELD_EXPIRED, HELD_LIVE, heldCutoffs, IntakeError, SaveUnknown, trackForUpload, UploadHeld, type Analysis, type SubmissionMeta } from "./intake";
import { recordIncident, recordIncidentOnce } from "./incidents";
import { APP_URL, noLinks, sendMailLater } from "./mail";
import { SCAN_REFUSED, wakeScanner } from "./scan";
import { chargeScanner, refundScanner, senderScope, type ScanCharge } from "./scan-budget";
import { completeStemUpload } from "./stems";
import { uploadsPaused } from "./switches";
import { completeLibraryUpload, isLibraryMeta, libraryForUpload } from "./library";
import { receiptToken, receiptUrl } from "./receipt-token";

/**
 * Hold and scan (plan B10 option 3, owner 26 Oct). The virus scanner sleeps when idle; an upload (a track, or a stem
 * sent from a receipt) finished while it's asleep (or down) is held instead of refused, and this job, every 15 minutes
 * (`/api/cron/scan-held`), wakes the scanner once for the whole batch and finishes each held upload exactly as the
 * sender's own request would have.
 *
 *   clean             the track is made and the sender's "Delivered" email goes out (their receipt)
 *   flagged           the file is discarded; the sender is emailed that it couldn't be accepted
 *   refused           anything else that stops it (the desk closed or filled up meanwhile): discarded, sender emailed why
 *   still no scanner  stays held, however long the scanner is down (owner, 8 Dec: an upload is never refused because
 *                     the scanner is unavailable). It never answered (asleep, unreachable, timed out): the rest of the
 *                     batch waits for the next run instead of each waiting
 *   no verdict        the scanner answered for this file without a verdict (a 5xx, a body without one): still a scanner
 *                     hold, never refused for it; the batch goes on to the next file, and this one waits longer before
 *                     each next try (15 min doubling, at most 6 h; the admins are told after HELD_MISSES_ALERT)
 *   can't be checked  the scanner says it can't check this file: tried again next run, refused after HELD_MAX_TRIES
 *   budget spent      (src/lib/scan-budget.ts) stays held for the next day's budget; the scanner isn't woken for it
 *   held a day        (HELD_TTL, every reason but "scanner") the sender is told it wasn't sent, and the file is deleted
 *   30 days old       (HELD_SCANNER_MAX, from when the upload started, whatever the reason) the same
 *
 * The longest-untried upload goes first (uploads.held_last_try, set on every try), so no file stays at the head.
 *
 * Nothing unscanned ever becomes a track: completeUpload runs the full check again, scan included.
 */
export const HELD_BATCH = 20;
/**
 * The cron function is stopped at 300 s (maxDuration), and a stopped run records nothing. The batch plans for 260 s,
 * starts no file with under 60 s left, and gives each scan only the time left minus 20 s to seal and save the track.
 */
export const HELD_BUDGET_MS = 260_000;
const HELD_MIN_LEFT_MS = 60_000;
const HELD_FINISH_MS = 20_000;
/** A held upload older than this is stuck (a normal one clears in the next 15-minute run): the admins are told. */
export const HELD_STUCK_MS = 60 * 60_000;
/** While uploads stay stuck, the alert repeats at most this often. */
const HELD_STUCK_ALERT_EVERY_MS = 6 * 60 * 60_000;
/** An upload the scanner answered for without a verdict waits this long before its next try, doubling each time. */
export const HELD_BACKOFF_MS = 15 * 60_000;
/** The longest that wait gets. */
export const HELD_BACKOFF_MAX_MS = 6 * 60 * 60_000;

type Held = { id: string; receiver_id: number; file_key: string; meta: string; held_analysis: string | null; held_at: number };
type StemMeta = { kind?: string; trackId?: number; name?: string };

/**
 * What a held upload is, for finishing it and for telling its sender: a track (its details are in the upload) or a
 * stem for a track already on a desk (the sender's email comes from that track; they send stems from its receipt).
 */
async function describe(up: Held, receiver: Pick<User, "handle">) {
  const meta = JSON.parse(up.meta) as Partial<SubmissionMeta> & StemMeta;
  // Projects (src/lib/library.ts): the account's own upload; it hears about it, and uploads again from Projects.
  if (isLibraryMeta(meta))
    return { kind: "track" as const, library: true, meta, label: oneLine(meta.title ?? "your track"), email: meta.email, resend: `${APP_URL}/dashboard/projects`, token: null };
  if (meta.kind !== "stem")
    return { kind: "track" as const, meta, label: noLinks(oneLine(meta.title ?? "your track")), email: meta.email, resend: `${APP_URL}/${receiver.handle}`, token: null };
  const t = await q.get<{ id: number; token_sealed: string | null; email: string | null }>(
    "SELECT t.id, t.token_sealed, s.email FROM tracks t LEFT JOIN senders s ON s.id = t.sender_id WHERE t.id = ?",
    meta.trackId ?? 0,
  );
  return { kind: "stem" as const, meta, label: noLinks(oneLine(meta.name ?? "your stem")), email: t?.email ?? undefined, resend: t ? receiptUrl(t) : null, token: t ? receiptToken(t) : null };
}

/** The receipt link is a private link: the stored copy of the email hides it (src/lib/mail.ts). */
const mailSender = (receiver: Pick<User, "id">, d: Awaited<ReturnType<typeof describe>>, subject: string, body: string) =>
  d.email ? sendMailLater({ userId: receiver.id, to: d.email, subject, body, secrets: [d.token] }) : Promise.resolve();

const couldntFinish = (e: unknown, message = "A held upload couldn't be finished") =>
  recordIncident("upload_failed", message, e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e), "held uploads");

/** For when it can't be told whether an upload was refused: if it was, no later run comes back to it. */
const NOT_SURE_TOLD = "A held upload couldn't be finished, and its sender may not have been told";

/**
 * Refuses a held upload. "over" once its record is gone or no longer held, so its sender can be told. "gone" when
 * someone else had already removed the record (the sender was erased, or another request finished it): no one is told.
 * "held" when refusing it failed and it's still held: the next run tries again, and no one is told yet. "held" too when
 * nobody can say, even asked twice: no later run comes back to it if it was in fact refused, so the incident says its
 * sender may not have been told. Never throws, so one failure doesn't end the run.
 */
async function drop(up: Held, reason: string): Promise<"over" | "gone" | "held"> {
  try {
    return (await discardUpload(up.id, [up.file_key], reason, { linkLive: true })) ? "over" : "gone";
  } catch (e) {
    const state = await stateOf(up.id).catch(() => null);
    await couldntFinish(e, state === null ? NOT_SURE_TOLD : undefined);
    return state ?? "held";
  }
}

/** Whether an upload still waits for a later run ("held"), was refused and keeps its record for a while ("over"), or has
 * no record ("gone"). Asked again if the first look fails, since it's often the connection that just dropped. */
const stateOf = async (id: string) => {
  const look = () => q.get<{ held: boolean }>("SELECT held_at IS NOT NULL AS held FROM uploads WHERE id = ?", id);
  const row = await look().catch(look);
  return row ? (row.held ? "held" : "over") : "gone";
};

export type ScanDelivery = { kind: "track" | "stem" | "project"; id: number; deskId: number };

export async function scanHeldUploads(
  at = now(),
  { until = Date.now() + HELD_BUDGET_MS, deliveries }: { until?: number; deliveries?: ScanDelivery[] } = {},
) {
  const out = { delivered: 0, refused: 0, gaveUp: 0, waiting: 0 };
  // While "Pause all uploads" is on, nothing is scanned, refused or given up on, and no one is emailed. Looked at again
  // before each file: a run takes minutes.
  if (await uploadsPaused()) return { ...out, waiting: (await heldUploads()).count };

  // Held for a day for a reason other than the scanner being unavailable (a spent budget, a file it couldn't check), or
  // any hold whose upload started more than HELD_SCANNER_MAX ago: tell the sender and let the file go. A younger scanner
  // hold doesn't run out; it's rescanned below every run.
  // One a completion is working on right now is left to it.
  const expired = await q.all<Held>(
    `SELECT id, receiver_id, file_key, meta, held_analysis, held_at FROM uploads WHERE ${HELD_EXPIRED} AND (claimed_at IS NULL OR claimed_at < ?) LIMIT ?`,
    ...heldCutoffs(at),
    at - CLAIM_MS,
    HELD_BATCH,
  );
  for (const [i, up] of expired.entries()) {
    if (await uploadsPaused()) {
      out.waiting += expired.length - i;
      return out;
    }
    const receiver = await q.get<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, up.receiver_id);
    const d = receiver ? await describe(up, receiver) : null;
    const dropped = await drop(up, "held upload never scanned");
    if (dropped === "held") out.waiting++;
    if (dropped !== "over") continue;
    if (receiver && d)
      await mailSender(
        receiver,
        d,
        "library" in d ? `Your track wasn't added to Projects: ${d.label}` : `Your ${d.kind} wasn't sent: ${d.label}`,
        "library" in d
          ? `We couldn't run the virus check on "${d.label}", so it wasn't added to Projects and the file has been deleted. Please upload it again: ${d.resend}`
          : `We couldn't run the virus check on "${d.label}" for ${receiver.name}, so it wasn't sent and the file has been deleted.${d.resend ? ` Please send it again: ${d.resend}` : ""}`,
      );
    await recordIncident("upload_failed", "A held upload was never scanned; its sender was told to send again", `receiver #${up.receiver_id}`, "held uploads");
    out.gaveUp++;
  }

  // Stuck: every run "succeeds" with the same uploads waiting (6 Dec: 9 Projects uploads for hours, found only by
  // asking). Tell the admins once, not every run.
  const stuck = await q.get<{ n: number; oldest: number | null }>("SELECT COUNT(*)::int AS n, MIN(held_at) AS oldest FROM uploads WHERE held_at < ?", at - HELD_STUCK_MS);
  if (Number(stuck?.n ?? 0) > 0) {
    // A spent daily budget holds uploads until tomorrow on purpose: said in the alert, so the admins can tell which it is.
    const spent = await q.all<{ scope: string }>("SELECT scope FROM scanner_budget WHERE day = ? AND spent_at IS NOT NULL", new Date(at).toISOString().slice(0, 10));
    const siteWide = spent.some((r) => r.scope === "all");
    const budgets = spent.filter((r) => r.scope !== "all").length;
    await recordIncidentOnce(
      "held_uploads_stuck",
      HELD_STUCK_ALERT_EVERY_MS,
      "upload_failed",
      `${stuck!.n} upload${Number(stuck!.n) === 1 ? " has" : "s have"} waited over an hour for the virus check`,
      `oldest held ${Math.round((at - Number(stuck!.oldest)) / 60_000)} min ago; ${
        siteWide
          ? "the site-wide daily scan budget is spent (every upload waits for tomorrow)"
          : budgets
            ? `${budgets} daily scan budget${budgets === 1 ? " is" : "s are"} spent today (uploads from those senders wait for tomorrow)`
            : "no daily scan budget is spent today"
      }; check the scanner and the held-uploads runs`,
      "held uploads",
    );
  }

  // Longest-untried first; one the scanner keeps answering without a verdict sits out its backoff. One that has run
  // out (past the expiry pass's limit of HELD_BATCH a run) is left for a later expiry pass, never scanned.
  const due = await q.all<Held>(
    `SELECT id, receiver_id, file_key, meta, held_analysis, held_at FROM uploads WHERE ${HELD_LIVE} AND (claimed_at IS NULL OR claimed_at < ?)
       AND (COALESCE(held_misses, 0) = 0 OR held_last_try IS NULL OR held_last_try < ? - LEAST(? * POWER(2, LEAST(held_misses, 6) - 1), ?))
     ORDER BY held_last_try NULLS FIRST, held_at LIMIT ?`,
    ...heldCutoffs(at),
    at - CLAIM_MS,
    at,
    HELD_BACKOFF_MS,
    HELD_BACKOFF_MAX_MS,
    HELD_BATCH,
  );
  const tried = (id: string) => q.run("UPDATE uploads SET held_last_try = ? WHERE id = ?", at, id);
  if (!due.length) return out;
  // Not enough of the run left to finish a file: wait for the next run rather than be cut off half-way.
  const left = () => until - Date.now();
  if (left() < HELD_MIN_LEFT_MS) {
    out.waiting = due.length;
    return out;
  }
  // One wake-up for the whole batch, sent just before the first file whose sender has budget left and charged to them,
  // so held files nobody may scan today never wake the scanner. Each check below still waits for it to be ready.
  let woken = false;
  // The wake-up's charge is handed back if no file in the run got a real answer from the scanner (src/lib/scan-budget.ts):
  // set only once a scan has run (onScanned), never by a refusal before any scan (expired, desk closed or full, not audio).
  let wakeCharge: ScanCharge | null = null;
  let answered = false;
  const onScanned = () => {
    answered = true;
  };
  for (const [i, up] of due.entries()) {
    if (left() < HELD_MIN_LEFT_MS || (await uploadsPaused())) {
      out.waiting += due.length - i;
      break;
    }
    const receiver = await q.get<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, up.receiver_id);
    const d = receiver ? await describe(up, receiver) : null;
    if (!receiver || !d || (d.kind === "stem" && !d.token)) {
      if ((await drop(up, "held upload for a removed account or track")) === "held") out.waiting++;
      else out.refused++;
      continue;
    }
    if (!woken) {
      // The wake-up alone isn't a scan for this sender: each file below is charged as its own scan.
      const charge = await chargeScanner(senderScope(d.email, receiver.id), undefined, { scan: false });
      if (!charge.ok && charge.scope === "all") {
        out.waiting += due.length - i;
        break;
      }
      if (!charge.ok) {
        // This sender's budget is spent: to the back of the queue, so it never holds up anyone else's.
        await tried(up.id);
        out.waiting++;
        continue;
      }
      await wakeScanner();
      woken = true;
      wakeCharge = charge;
    }
    const analysis = JSON.parse(up.held_analysis ?? "null") as Analysis | null;
    await tried(up.id);
    // Set when the completion itself refused the upload: its sender is told. Otherwise it's refused here.
    let ended = false;
    try {
      // A scan that runs into the end of the run counts as "no scanner": the file stays held, it isn't refused.
      const scanDeadlineMs = left() - HELD_FINISH_MS;
      const opts = { from: "batch" as const, scanDeadlineMs, onScanned, onEnded: () => (ended = true) };
      const audio = analysis ?? { duration: null, bpm: null, peaks: null };
      const kind = d.kind === "stem" ? "stem" : "library" in d ? "project" : "track";
      const saved =
        d.kind === "stem"
          ? await completeStemUpload(d.token!, up.id, opts)
          : "library" in d
            ? await completeLibraryUpload(receiver, up.id, audio, opts)
            : await completeUpload(receiver, up.id, audio, opts);
      if ("id" in saved) {
        deliveries?.push({ kind, id: Number(saved.id), deskId: receiver.id });
        out.delivered++;
      } else {
        // A stem for a deleted parent is acknowledged to the sender, but no stem was saved.
        out.refused++;
      }
    } catch (e) {
      if (e instanceof UploadHeld) {
        // This sender's budget is spent (their file waits for tomorrow), the scanner can't check this file (it's tried
        // again next run), or it answered for this file without a verdict (backed off): the rest of the batch goes on.
        if (e.reason === "budget" || e.reason === "file" || (e.reason === "scanner" && e.answered && !e.stop)) {
          out.waiting++;
          continue;
        }
        // No answer at all from the scanner after waiting for it, the scanner says it's failing (backed off), or
        // everyone's budget is spent: the rest stay held for the next run, so a down scanner costs one wait per run.
        out.waiting += due.length - i;
        break;
      }
      // The sender's own retry got there first: leave it to that request.
      if (e instanceof IntakeError && e.message === BEING_SAVED) continue;
      if (e instanceof IntakeError) {
        const dropped = ended ? "over" : await drop(up, "held upload refused");
        if (dropped === "held") out.waiting++;
        if (dropped === "gone") out.refused++;
        if (dropped !== "over") continue;
        if ("library" in d) await mailSender(receiver, d, `Your track wasn't added to Projects: ${d.label}`, e.status === 422 ? `"${d.label}": ${SCAN_REFUSED}` : `"${d.label}" wasn't added to Projects: ${e.message}`);
        else await mailSender(receiver, d, `Your ${d.kind} wasn't sent: ${d.label}`, e.status === 422 ? `"${d.label}" for ${receiver.name}: ${SCAN_REFUSED}` : `"${d.label}" for ${receiver.name} wasn't sent: ${e.message}`);
        out.refused++;
        continue;
      }
      // Nobody can say yet whether this one was saved: it stays for the next run, and the rest of the batch goes on.
      if (e instanceof SaveUnknown) {
        await couldntFinish(e.cause);
        out.waiting++;
        continue;
      }
      // A failure after saving still counts when the destination record exists.
      let saved: { id: number } | undefined;
      let state: Awaited<ReturnType<typeof stateOf>> = "gone";
      try {
        saved =
          d.kind === "stem"
            ? await q.get<{ id: number }>("SELECT id FROM stems WHERE track_id = ? AND file_key = ?", d.meta.trackId ?? 0, up.file_key)
            : "library" in d
              ? await libraryForUpload(receiver.id, up.id)
              : await trackForUpload(receiver.id, up.id);
        if (!saved) state = await stateOf(up.id);
      } catch (err) {
        // As above: nobody can say yet, so it stays for the next run.
        console.error("[held-uploads] couldn't look for a failed upload's record", err);
        await couldntFinish(e, NOT_SURE_TOLD);
        out.waiting++;
        continue;
      }
      if (saved) {
        console.error("[held-uploads] after-save step failed", e);
        deliveries?.push({ kind: d.kind === "stem" ? "stem" : "library" in d ? "project" : "track", id: Number(saved.id), deskId: receiver.id });
        out.delivered++;
        continue;
      }
      // No track and no record: it was removed on purpose meanwhile (the sender was erased), so no one is emailed.
      if (state === "gone" && !ended) {
        // The error's own words can hold the address just erased, so only its kind is kept.
        const { name, code } = (e ?? {}) as { name?: unknown; code?: unknown };
        await recordIncident("upload_failed", "A held upload's record was gone before its track was made; no one was emailed", [name, code].filter(Boolean).join(" ") || "Unknown error", "held uploads");
        out.refused++;
        continue;
      }
      // No track and no upload waiting any more: it was refused. Never counted as delivered; the sender is told to send again.
      if (state !== "held") {
        if ("library" in d) await mailSender(receiver, d, `Your track wasn't added to Projects: ${d.label}`, `"${d.label}" wasn't added to Projects. Please upload it again: ${d.resend}`);
        else await mailSender(receiver, d, `Your ${d.kind} wasn't sent: ${d.label}`, `"${d.label}" for ${receiver.name} wasn't sent. Please send it again: ${d.resend}`);
        await recordIncident("upload_failed", "A held upload was lost before its track was made; its sender was told to send again", e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e), "held uploads");
        out.refused++;
        continue;
      }
      // Anything unexpected: logged, and the upload stays held (its claim runs out and the next run tries again).
      await couldntFinish(e);
      out.waiting++;
    }
  }
  if (woken && !answered) await refundScanner(wakeCharge).catch((e) => console.error("[held-uploads] couldn't hand back the wake-up charge", e));
  return out;
}

/** How many uploads are waiting for their virus check, and since when: for ops and the health report. */
export async function heldUploads() {
  const row = await q.get<{ n: number; oldest: number | null }>("SELECT COUNT(*)::int AS n, MIN(held_at) AS oldest FROM uploads WHERE held_at IS NOT NULL");
  return { count: Number(row?.n ?? 0), oldest: row?.oldest == null ? null : Number(row.oldest) };
}

/** Reasons recorded by intake, including scanner holds created before held_reason existed. */
export async function heldUploadReasons() {
  const reasons = await q.all<{ reason: string; count: number; oldest: number }>(
    "SELECT COALESCE(held_reason, 'scanner') AS reason, COUNT(*)::int AS count, MIN(held_at) AS oldest FROM uploads WHERE held_at IS NOT NULL GROUP BY 1 ORDER BY 1",
  );
  return {
    reasons,
    count: reasons.reduce((count, row) => count + row.count, 0),
    oldest: reasons.length ? Math.min(...reasons.map((row) => row.oldest)) : null,
  };
}

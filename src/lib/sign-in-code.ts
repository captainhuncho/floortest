import "server-only";
import crypto from "node:crypto";
import { now, q } from "@/lib/db";
import { env } from "@/lib/env";
import { record } from "@/lib/ratelimit";

// The emailed 6-digit code store, shared by the website's "email me a code" sign-in and the app's email confirmation
// (board #122), moved here from src/app/(auth)/actions.ts unchanged. Rate limits on asking and guessing stay with each caller.

export const CODE_MS = 10 * 60_000;
export const CODE_TRIES = 5;
// Keyed with the app secret, so a leaked table can't be brute-forced back into codes.
const codeHash = (userId: number, code: string) => crypto.createHmac("sha256", env.secret).update(`${userId}:${code}`).digest("hex");
const deviceHash = (device: string) => crypto.createHash("sha256").update(device).digest("hex");
export const DEVICE = /^[A-Za-z0-9_-]{32}$/;
/** Live codes an account can have at once, across browsers. A new browser past it gets none; older ones are never replaced. */
const LIVE_CODES = 5;

/**
 * A new code for this account on this device, replacing only this device's earlier one. Returns the code to email, or
 * null when the account already has LIVE_CODES live codes from other devices (then nothing is stored or sent).
 */
export async function storeSignInCode(userId: number, device: string): Promise<string | null> {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  const requester = deviceHash(device);
  // Only while the account has fewer than LIVE_CODES live codes from other browsers: past that, nothing is stored or sent.
  // The account's row is locked for the count and the write, so requests at the same moment can't overshoot the cap.
  const saved = await q.tx(async (db) => {
    await db.get("SELECT id FROM users WHERE id = ? FOR UPDATE", userId);
    return db.run(
      `INSERT INTO sign_in_codes (user_id, requester, code_hash, attempts, expires_at, created_at)
       SELECT ?, ?, ?, 0, ?, ? WHERE (SELECT COUNT(*) FROM sign_in_codes WHERE user_id = ? AND requester <> ? AND expires_at > ?) < ?
       ON CONFLICT (user_id, requester) DO UPDATE SET code_hash = excluded.code_hash, attempts = 0, expires_at = excluded.expires_at, created_at = excluded.created_at`,
      userId,
      requester,
      codeHash(userId, code),
      now() + CODE_MS,
      now(),
      userId,
      requester,
      now(),
      LIVE_CODES,
    );
  });
  if (!saved.changes) {
    // Shown on Admin → Security: someone may be keeping this account's codes full.
    await record("login_code_full", String(userId));
    return null;
  }
  return code;
}

/** Whether this device already has a live code with tries left (so a new one isn't sent and its tries aren't reset). */
export async function liveSignInCode(userId: number, device: string): Promise<boolean> {
  return !!(await q.get("SELECT 1 FROM sign_in_codes WHERE user_id = ? AND requester = ? AND expires_at > ? AND attempts < ?", userId, deviceHash(device), now(), CODE_TRIES));
}

/** Counts one try and compares it; deletes the code when right. `attempts` is the count after this try, or null. */
async function spendTry(userId: number, device: string, code: string) {
  // Each try is counted before the code is compared, in one statement, so parallel guesses can't all slip in at once.
  // Run for a missing account too (it matches nothing), so the time taken doesn't tell the two apart.
  const row = await q.get<{ code_hash: string; attempts: number }>(
    "UPDATE sign_in_codes SET attempts = attempts + 1 WHERE user_id = ? AND requester = ? AND expires_at > ? AND attempts < ? RETURNING code_hash, attempts",
    userId,
    deviceHash(device),
    now(),
    CODE_TRIES,
  );
  const ok = userId > 0 && !!row && code.length === 6 && crypto.timingSafeEqual(Buffer.from(codeHash(userId, code)), Buffer.from(row.code_hash));
  if (!ok) return { ok: false, attempts: row ? Number(row.attempts) : null };
  // Used once: deleting it is what makes the code single-use.
  const used = await q.run("DELETE FROM sign_in_codes WHERE user_id = ? AND requester = ? AND code_hash = ?", userId, deviceHash(device), row.code_hash);
  return { ok: used.changes > 0, attempts: Number(row.attempts) };
}

/**
 * Checks and uses up this device's code. True only for the right, live, unused code within its CODE_TRIES tries. Pass
 * userId 0 for an email with no account: the same query runs (and matches nothing), so the time taken doesn't tell.
 */
export async function spendSignInCode(userId: number, device: string, code: string): Promise<boolean> {
  return (await spendTry(userId, device, code)).ok;
}

/**
 * The same check, telling a spent code apart: "spent" only when this device's live code has had all CODE_TRIES tries
 * (the try that reaches the limit, and every try after, even a right one). Missing, expired, used or wrong under the
 * limit are all "failed", never told apart. Only for screens that may say "ask for a new code"; sign-in keeps one answer.
 */
export async function spendSignInCodeTelling(userId: number, device: string, code: string): Promise<"ok" | "failed" | "spent"> {
  const t = await spendTry(userId, device, code);
  if (t.ok) return "ok";
  if (t.attempts !== null) return t.attempts >= CODE_TRIES ? "spent" : "failed";
  const spent = await q.get("SELECT 1 FROM sign_in_codes WHERE user_id = ? AND requester = ? AND expires_at > ? AND attempts >= ?", userId, deviceHash(device), now(), CODE_TRIES);
  return spent ? "spent" : "failed";
}

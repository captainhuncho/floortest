import "server-only";
import crypto from "node:crypto";
import { now, q, type Queryable } from "./db";
import { env } from "./env";
import { endTwoStepHold } from "./login-limits";

/**
 * The browser session cookie. On the live site it carries the `__Host-` prefix: the browser then sends it only over
 * HTTPS, only to this exact host, and no subdomain can set or overwrite it. Locally it has the plain name.
 */
export const sessionCookie = (prod: boolean) => (prod ? "__Host-floortest_session" : "floortest_session");
/**
 * The live site's name before 15 Oct 2026. Never read on the live site: any `*.floortest.app` subdomain could plant
 * it, unlike the `__Host-` one. The old fallback that still read it was removed on 31 Oct 2026; the name is kept only
 * so sign-in and sign-out clear it from old browsers.
 */
export const OLD_SESSION_COOKIE = "floortest_session";

/** The session token a browser sent: only ever the current cookie name. */
export function readSessionToken(jar: { get(name: string): { value: string } | undefined }, prod: boolean) {
  return jar.get(sessionCookie(prod))?.value;
}

/** Well inside the app's own 30 s limit on a request. It bounds each wait for a lock, not the wait for a connection. */
const LOCK_WAIT_MS = 5_000;

/**
 * One transaction that waits LOCK_WAIT_MS at most for each lock, then fails with nothing changed. It sets its own
 * isolation level, first of all, whatever the database's default: after a wait, a statement must see the row as it is now.
 */
export const sessionTx = <T>(work: (db: Queryable) => Promise<T>) =>
  q.tx(async (db) => {
    await db.run("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await db.get("SELECT set_config('lock_timeout', ?, true)", String(LOCK_WAIT_MS));
    return work(db);
  });

/**
 * Locks the account's row until the transaction ends. An app refresh, a password reset and the sign-outs in this file,
 * app-auth.ts and app-security.ts take it before any session row, so they take turns. The website's own sign-out and
 * the nightly clean-up don't need it. False when there is no such account.
 */
export const lockAccount = async (db: Queryable, userId: number) =>
  !!(await db.get("SELECT id FROM users WHERE id = ? FOR NO KEY UPDATE", userId));

/** Ends the account's browser and app sessions, except `keep`; returns how many. Pass `db` to run inside the caller's transaction. */
export async function endSessions(userId: number, o: { keep?: string | null; db?: Queryable } = {}): Promise<number> {
  const { db, keep } = o;
  if (!db) return sessionTx((t) => endSessions(userId, { keep, db: t }));
  await lockAccount(db, userId);
  return (await db.run("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?", userId, keep ?? "")).changes;
}

/**
 * Ends every way into the account after its password changes or is reset: every browser and app session (except
 * `keep`, the browser doing the change, when given), every ops (admin area) session, and any reset link not yet used,
 * so an old emailed link can't set the password again. Also any emailed sign-in code, half-finished two-step sign-in
 * and pending email change (owner, 5 Nov: nothing emailed before the change keeps working after it). It also ends any
 * two-step hold, so the owner who changes the password after a warning isn't held for up to 24 hours. All of it or none:
 * in one transaction, the caller's when `db` is passed.
 */
export async function revokeAllSessions(userId: number, o: { keep?: string | null; db?: Queryable } = {}): Promise<number> {
  const { db, keep } = o;
  if (!db) return sessionTx((t) => revokeAllSessions(userId, { keep, db: t }));
  const ended = await endSessions(userId, { keep, db });
  const ops = await db.run("DELETE FROM admin_sessions WHERE user_id = ?", userId);
  await db.run("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL", now(), userId);
  await db.run("DELETE FROM login_codes WHERE user_id = ?", userId);
  await db.run("DELETE FROM sign_in_codes WHERE user_id = ?", userId);
  await db.run("DELETE FROM two_step_tickets WHERE user_id = ?", userId);
  await endTwoStepHold(userId, db);
  await db.run("UPDATE users SET pending_email = NULL, pending_email_token = NULL, pending_email_at = NULL WHERE id = ? AND pending_email_token IS NOT NULL", userId);
  return ended + ops.changes;
}

/** A browser session nobody has used for this long ends, even inside its 30 days. App sessions refresh themselves and are exempt. */
export const WEB_IDLE_MS = 14 * 86_400_000;
/** "Last seen" is written at most this often, so an open desk doesn't write on every request. */
export const TOUCH_EVERY_MS = 3_600_000;

export type SessionRow = { id: string; kind: "web" | "app"; device: string; createdAt: number; lastSeenAt: number | null; current: boolean };

/** One-device sign-outs an hour per account, from the website and the app together (one bucket). */
export const DEVICE_SIGNOUT_BUCKET = "device_signout";
export const DEVICE_SIGNOUTS_PER_HOUR = 30;

/**
 * The id the Security page (and the app's) uses for a session: keyed with the app secret and bound to the account, so
 * the page never holds the session's lookup key (the token hash, which app access tokens also carry), and an id means
 * nothing for any other account.
 */
export const deviceId = (userId: number, tokenHash: string) =>
  crypto.createHmac("sha256", env.secret).update(`device:${userId}:${tokenHash}`).digest("hex").slice(0, 32);

/** Every live session of an account, most recently seen first: the devices list on the Security page. */
export async function listSessions(userId: number, currentHash: string | null, at = now()): Promise<SessionRow[]> {
  const rows = await q.all<{ token_hash: string; kind: "web" | "app"; device: string; label: string; created_at: number; last_seen_at: number | null }>(
    `SELECT token_hash, kind, device, label, created_at, last_seen_at FROM sessions
     WHERE user_id = ? AND expires_at > ? AND (kind <> 'web' OR COALESCE(last_seen_at, created_at) > ?)
     ORDER BY COALESCE(last_seen_at, created_at) DESC`,
    userId,
    at,
    at - WEB_IDLE_MS,
  );
  return rows.map((r) => ({
    id: deviceId(userId, r.token_hash),
    kind: r.kind,
    device: r.kind === "app" ? r.label || "FloorTest app" : r.device || "A browser",
    createdAt: Number(r.created_at),
    lastSeenAt: r.last_seen_at == null ? null : Number(r.last_seen_at),
    current: r.token_hash === currentHash,
  }));
}

/**
 * Ends one of the account's own sessions, by its id on the devices list (`deviceId`). True if it was live. A phone gets
 * a new id each time it renews, so an id from before that still ends the same sign-in; the sign-in `current` (the asking
 * session) belongs to is never ended this way, even if it renewed a moment ago.
 */
export async function endSession(userId: number, id: string, current: string | null = null) {
  return sessionTx(async (db) => {
    await lockAccount(db, userId);
    const rows = await db.all<{ token_hash: string }>("SELECT token_hash FROM sessions WHERE user_id = ?", userId);
    const live = rows.find((r) => deviceId(userId, r.token_hash) === id);
    if (live) return (await db.run("DELETE FROM sessions WHERE user_id = ? AND token_hash = ?", userId, live.token_hash)).changes > 0;
    const swapped = await db.all<{ token_hash: string; signed_in_at: number }>("SELECT token_hash, signed_in_at FROM app_refresh_spent WHERE user_id = ?", userId);
    const before = swapped.find((r) => deviceId(userId, r.token_hash) === id);
    if (!before) return false;
    const { changes } = await db.run(
      `DELETE FROM sessions WHERE user_id = ? AND kind = 'app' AND created_at = ?
       AND NOT EXISTS (SELECT 1 FROM sessions c WHERE c.token_hash = ? AND c.user_id = sessions.user_id AND c.kind = 'app' AND c.created_at = sessions.created_at)
       AND NOT EXISTS (SELECT 1 FROM app_refresh_spent c WHERE c.token_hash = ? AND c.user_id = sessions.user_id AND c.signed_in_at = sessions.created_at)`,
      userId, before.signed_in_at, current ?? "", current ?? "",
    );
    return changes > 0;
  });
}

/** Records that a session was just used, at most once an hour. True when it wrote. */
export async function touchSession(hash: string, lastSeenAt: number | null, at = now()) {
  if (lastSeenAt != null && at - lastSeenAt < TOUCH_EVERY_MS) return false;
  await q.run("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?", at, hash);
  return true;
}

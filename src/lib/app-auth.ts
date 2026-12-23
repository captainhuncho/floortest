import "server-only";
import { cleanText } from "./clean-text";
import crypto from "node:crypto";
import { audit } from "./audit";
import { lockAccount } from "./sessions";
import { hashToken } from "./token-hash";
import { now, q, USER_COLUMNS, type Queryable, type User } from "./db";
import { env } from "./env";
import { deskNeedsTerms, TERMS_NEEDED_ERROR } from "./terms-record";

/**
 * Sign-in for the mobile app (/api/v1). The phone never holds database or storage keys, only two tokens:
 * - a refresh token: random, stored hashed in the `sessions` table as kind 'app' (60 days, replaced on every use, and
 *   never past APP_SESSION_MAX_MS after the first sign-in), so "sign out everywhere", password changes and ops
 *   sign-outs end it like any browser session;
 * - an access token: signed, 15 minutes, bound to that session row, sent as `Authorization: Bearer …`.
 * Every request re-checks that the session still exists and the account isn't suspended, so revoking is immediate.
 */
const REFRESH_MS = 60 * 24 * 3_600_000;
/**
 * However often the app refreshes, a sign-in lasts at most this long; then the person signs in again. The first
 * sign-in time is carried from row to row in `created_at` on every refresh. Rows issued before this cap existed held
 * the time of their latest refresh there, so for those the 90 days count from that refresh (at most one extra
 * lifetime once, then the clock is carried like any other).
 */
export const APP_SESSION_MAX_MS = 90 * 24 * 3_600_000;
export const ACCESS_MS = 15 * 60_000;

const sign = (body: string) => crypto.createHmac("sha256", env.secret).update(`app-access:${body}`).digest("base64url");

function accessToken(userId: number, session: string, at = now()) {
  const body = `${userId}.${session}.${at + ACCESS_MS}`;
  return `${body}.${sign(body)}`;
}

/** Starts an app session after a successful sign-in (or carries one on: `signedInAt` is when that sign-in was). */
export async function issueAppSession(userId: number, rawLabel: string, signedInAt = now(), db: Queryable = q) {
  // The device name is shown on the devices list and in alerts: plain text only.
  const label = cleanText(rawLabel, 100) || "FloorTest app";
  const t = now();
  const refresh = crypto.randomBytes(32).toString("base64url");
  const session = hashToken(refresh);
  const expires = Math.min(t + REFRESH_MS, signedInAt + APP_SESSION_MAX_MS);
  await db.run(
    "INSERT INTO sessions (token_hash, user_id, expires_at, created_at, kind, label, last_seen_at) VALUES (?,?,?,?,?,?,?)",
    session, userId, expires, signedInAt, "app", label.slice(0, 80), t,
  );
  return { accessToken: accessToken(userId, session), refreshToken: refresh, expiresIn: ACCESS_MS / 1000 };
}

/**
 * Swaps a refresh token for new ones (the old one stops working). Null if it's unknown, expired, revoked or the sign-in
 * is older than APP_SESSION_MAX_MS (its row is removed; one past its own end stays for the nightly clean-up).
 * `{ needsVerify: true }` when the account's email isn't confirmed (board #122): signing in again sends the code that
 * confirms it.
 *
 * One transaction: if a step fails nothing has changed and the old token still works, while a refusal is an answer, so
 * what it removed stays removed. The account's row is locked before any session is touched, the order every transaction
 * that ends sessions uses, so the same token sent twice, or a password change at the same moment, takes its turn.
 * It waits LOCK_WAIT_MS at most for that, then fails with nothing changed.
 */
export async function refreshAppSession(refresh: string) {
  const hash = hashToken(String(refresh).slice(0, 200));
  const { answer, ended } = await q.tx(async (db) => {
    await db.get("SELECT set_config('lock_timeout', ?, true)", String(LOCK_WAIT_MS));
    if (!(await lockAccountOf(db, hash))) return { answer: null, ended: null };
    const old = await takeAppSession(db, hash);
    return old ? { answer: await swapFor(db, hash, old), ended: null } : { answer: null, ended: await endSpentChain(db, hash) };
  });
  // After the commit: a log that can't be written must not undo the ending.
  if (ended) await audit(ended.userId, "app_token_reused", ended.detail);
  return answer;
}

/** Well inside the app's own 30 s limit on a request. It bounds each wait for a lock, not the wait for a connection. */
const LOCK_WAIT_MS = 5_000;

type OldSession = { user_id: number; label: string; created_at: number; expires_at: number };

/** Locks the account a refresh token, live or already swapped, belongs to. False when the token is unknown. */
async function lockAccountOf(db: Queryable, hash: string) {
  const found = await db.get<{ user_id: number }>(
    "SELECT user_id FROM sessions WHERE token_hash = ? AND kind = 'app' UNION ALL SELECT user_id FROM app_refresh_spent WHERE token_hash = ? LIMIT 1",
    hash, hash,
  );
  // Only says whose row to lock: what the token is worth is read again once the lock is held.
  return !!found && lockAccount(db, found.user_id);
}

/** Removes the live app session this token belongs to and hands it back. */
const takeAppSession = (db: Queryable, hash: string) =>
  db.get<OldSession>(
    "DELETE FROM sessions WHERE token_hash = ? AND kind = 'app' AND expires_at > ? RETURNING user_id, label, created_at, expires_at",
    hash, now(),
  );

async function swapFor(db: Queryable, hash: string, old: OldSession) {
  // Remembered until it would have expired, so it coming back again can be recognised.
  await db.run(
    "INSERT INTO app_refresh_spent (token_hash, user_id, signed_in_at, expires_at) VALUES (?,?,?,?) ON CONFLICT (token_hash) DO NOTHING",
    hash, old.user_id, old.created_at, old.expires_at,
  );
  const signedInAt = Number(old.created_at);
  if (!(now() - signedInAt < APP_SESSION_MAX_MS)) return null;
  const live = await db.get<{ email_verified_at: number | null }>("SELECT email_verified_at FROM users WHERE id = ? AND suspended_at IS NULL", old.user_id);
  if (!live) return null;
  if (!live.email_verified_at) return { needsVerify: true as const };
  return issueAppSession(old.user_id, old.label, signedInAt, db);
}

/**
 * A refresh token that was already swapped is back: someone has a copy (or the app retried after a lost answer). We
 * can't tell whose copy is whose, so that sign-in ends on every row of its chain (same account, same first sign-in
 * time) and the account log says so, with how long before that the newest token had been made (an app row's
 * `last_seen_at` is set when it is made and never after). Other sign-ins on other devices are left alone.
 */
async function endSpentChain(db: Queryable, hash: string) {
  const spent = await db.get<{ user_id: number; signed_in_at: number }>(
    "DELETE FROM app_refresh_spent WHERE token_hash = ? RETURNING user_id, signed_in_at",
    hash,
  );
  if (!spent) return null;
  const rows = await db.all<{ last_seen_at: number | null }>(
    "DELETE FROM sessions WHERE user_id = ? AND kind = 'app' AND created_at = ? RETURNING last_seen_at",
    spent.user_id, spent.signed_in_at,
  );
  const made = Math.max(0, ...rows.map((r) => Number(r.last_seen_at ?? 0)));
  const ended = `${rows.length} app session${rows.length === 1 ? "" : "s"} ended`;
  return { userId: spent.user_id, detail: made ? `${ended}, renewed ${lapse(now() - made)} before` : ended };
}

/** A length of time in its largest whole unit: "40 sec", "12 min", "3 h", "2 d". */
function lapse(ms: number) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec} sec`;
  if (sec < 3600) return `${Math.floor(sec / 60)} min`;
  if (sec < 86_400) return `${Math.floor(sec / 3600)} h`;
  return `${Math.floor(sec / 86_400)} d`;
}

/**
 * Sign out on this phone: ends the session the Bearer token belongs to (`session`), even when no refresh token is sent,
 * and the refresh token's session if it is the same account's, renewed since or not. Another account's token is left alone.
 */
export async function endAppSession(refresh: string, userId: number, session: string) {
  const sent = hashToken(String(refresh).slice(0, 200));
  const ended = await q.tx(async (db) => {
    await lockAccount(db, userId);
    const r = await db.run(
      `DELETE FROM sessions WHERE user_id = ? AND kind = 'app' AND (token_hash IN (?, ?)
       OR created_at IN (SELECT signed_in_at FROM app_refresh_spent WHERE user_id = ? AND token_hash IN (?, ?)))`,
      userId, session, sent, userId, session, sent,
    );
    return r.changes;
  });
  if (ended) await audit(userId, "signed_out", "app");
}

/** Reads `token` without touching the database: who and which session, if genuine and unexpired. */
export function readAccessToken(token: string | null | undefined, at = now()) {
  const [id, session, exp, sig] = String(token ?? "").split(".");
  const userId = Number(id);
  if (!userId || !/^[a-f0-9]{64}$/.test(session ?? "") || !(Number(exp) > at) || !sig) return null;
  const want = Buffer.from(sign(`${id}.${session}.${exp}`));
  const got = Buffer.from(sig);
  return got.length === want.length && crypto.timingSafeEqual(got, want) ? { userId, session } : null;
}

/** The account behind a request's Bearer token, if that app session is still live. The app always works the person's
 * own desk, so they are its owner and the one acting (as `currentUser()` gives for your own desk on the web). */
export async function appUser(req: Request): Promise<User | null> {
  const t = readAccessToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""));
  if (!t) return null;
  const cols = USER_COLUMNS.split(", ").map((c) => `u.${c}`).join(", ");
  const u = await q.get<Omit<User, "actor_id" | "actor_name" | "role">>(
    `SELECT ${cols} FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.user_id = ? AND s.kind = 'app' AND s.expires_at > ? AND u.suspended_at IS NULL`,
    t.session, t.userId, now(),
  );
  return u ? { ...u, actor_id: u.id, actor_name: u.name, role: "owner" } : null;
}

/**
 * appUser for every app route but the Terms ones: the account, or a 403 telling the app to show the Terms when the
 * person hasn't agreed to the current ones or they can't be read (owner, 15 Nov: nobody gets in without agreeing).
 */
export async function appUserAgreed(req: Request): Promise<User | null | Response> {
  const u = await appUser(req);
  if (!u) return null;
  if (await deskNeedsTerms(false, u.id)) return Response.json({ error: TERMS_NEEDED_ERROR, termsNeeded: true }, { status: 403 });
  return u;
}

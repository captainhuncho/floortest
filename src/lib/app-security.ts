import "server-only";
import { issueAppSession, readAccessToken } from "./app-auth";
import { fail, json } from "./api-v1";
import { audit } from "./audit";
import { recordIncidentOnce } from "./incidents";
import { now, q, type Queryable, type User } from "./db";
import { breachedError } from "./breached";
import { EMAIL_HARD } from "./email-request-limits";
import { hashPassword } from "./password-hash";
import { mailPasswordChanged, savePassword } from "./password-reset";
import { liveSignInCode, spendSignInCodeTelling, storeSignInCode } from "./sign-in-code";
import { accountEmailAllowed } from "./email-budget";
import { afterResponse, greetName, sendMail } from "./mail";
import { passwordStrength } from "./password-strength";
import { allow, recentCount, record } from "./ratelimit";
import { listPasskeys, MAX_PASSKEYS } from "./passkeys";
import { DEVICE_SIGNOUT_BUCKET, DEVICE_SIGNOUTS_PER_HOUR, endSession, listSessions, lockAccount, revokeAllSessions, deviceId, sessionTx } from "./sessions";
import { stepUp } from "./step-up";

/**
 * The app's Sign-in and security screen (board #470, Phase A): the website's Security page rules, through the same
 * session, passkey and step-up code, the same account log lines and the same limits. Password, code and tokens are never
 * logged or put in an answer they didn't come from; failed checks give one answer whichever part was wrong.
 */

/** One answer for a wrong password or a wrong two-step code, so a guess never learns which half was right. */
export const STEP_UP_FAILED = "That password or code isn't right.";
export const USE_SIGN_OUT = "To sign out this device, use Sign out.";
export const DEVICE_NOT_FOUND = "That device wasn't found.";
/** A wrong, expired or used set-password code: one answer for all three (owner-approved words, spec v3.5). */
export const SET_CODE_FAILED = "That code didn't work. Check it, or send a new one.";
/** A set-password code that has had all its tries, even if this one is right (owner-approved words, spec v3.6). */
export const SET_CODE_SPENT = "Too many tries. Ask for a new code.";

/** How long a pending email change shows, as on the website. */
const PENDING_EMAIL_MS = 48 * 3_600_000;

/** The session behind the request's Bearer token (already checked live by appUser): this phone. */
export const bearerSession = (req: Request) => readAccessToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""))?.session ?? null;

/** Only the account holder on their own account (the website's requireRole("owner")); fails closed for anything else. */
export const notAccountOwner = (u: Pick<User, "role" | "id" | "actor_id">) =>
  u.role === "owner" && u.id === u.actor_id ? null : fail("Only the account owner can change how this account signs in.", 403);

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** What the screen shows. Dates are epoch ms; the device id is bound to this account and never a token hash. */
export async function securityView(u: Pick<User, "id" | "email" | "email_verified_at" | "totp_enabled_at" | "signin_alerts">, current: string | null) {
  const pending = await q.get<{ e: string | null }>("SELECT pending_email AS e FROM users WHERE id = ? AND pending_email_at > ?", u.id, now() - PENDING_EMAIL_MS);
  return {
    email: u.email,
    emailVerified: !!u.email_verified_at,
    pendingEmail: pending?.e ?? null,
    twoFactor: !!u.totp_enabled_at,
    signinAlerts: !!u.signin_alerts,
    devices: (await listSessions(u.id, current)).map((s) => ({
      id: s.id,
      device: s.device,
      app: s.kind === "app",
      current: s.current,
      signedIn: s.createdAt,
      lastUsed: s.lastSeenAt,
    })),
    passkeys: (await listPasskeys(u.id)).map((k) => ({
      id: Number(k.id),
      name: k.name,
      added: Number(k.created_at),
      lastUsed: k.last_used_at == null ? null : Number(k.last_used_at),
      synced: !!k.backed_up,
    })),
    maxPasskeys: MAX_PASSKEYS,
  };
}

const tooMany = (error = "Too many tries. Wait an hour and try again.") => {
  const r = fail(error, 429, { retryAfter: 3600 });
  r.headers.set("Retry-After", "3600");
  return r;
};

/** The website's step-up (password, and the two-step or recovery code when it's on). Null when it passed. */
export async function appStepUp(userId: number, b: Record<string, unknown>): Promise<Response | null> {
  const denied = await stepUp(userId, text(b.password, 200), text(b.code, 40));
  if (!denied) return null;
  if (denied.startsWith("Too many")) return tooMany(denied);
  return fail(STEP_UP_FAILED, 403);
}

/** Ends one of the account's own sessions by its device id; never this phone's. */
export async function signOutOneDevice(u: Pick<User, "id">, id: string, current: string | null) {
  if (!(await allow(DEVICE_SIGNOUT_BUCKET, String(u.id), DEVICE_SIGNOUTS_PER_HOUR, 3_600_000))) return tooMany();
  if (!/^[a-f0-9]{32}$/.test(id)) return fail(DEVICE_NOT_FOUND, 404);
  if (current && id === deviceId(u.id, current)) return fail(USE_SIGN_OUT, 400);
  if (!(await endSession(u.id, id, current))) return fail(DEVICE_NOT_FOUND, 404);
  await audit(u.id, "signed_out", "one device, from the app");
  return json({ ok: true });
}

/**
 * Ends every other session (browsers, other phones, the ops area) and gives this phone new tokens, so a copy of its old
 * ones stops working too. The new session keeps the first sign-in time, so the 90-day limit still counts from it. All of
 * it or none: if a step fails, this phone's old tokens still work.
 */
export async function signOutOtherDevices(u: Pick<User, "id">, current: string) {
  const done = await sessionTx(async (db) => {
    const phone = await rotateThisPhone(db, u.id, current);
    return phone && { tokens: phone.tokens, ended: await revokeAllSessions(u.id, { keep: phone.fresh, db }) };
  });
  if (!done) return fail("Sign in again.", 401);
  const { ended, tokens } = done;
  await audit(u.id, "signed_out_others", `${ended} device${ended === 1 ? "" : "s"}, from the app`);
  return json({ ended, ...tokens });
}

/** Sign-in alerts: on needs nothing more; off needs the step-up (checked by the caller). */
export async function setAppSigninAlerts(u: Pick<User, "id">, on: boolean) {
  await q.run("UPDATE users SET signin_alerts = ? WHERE id = ?", on ? 1 : 0, u.id);
  await audit(u.id, on ? "signin_alerts_on" : "signin_alerts_off", "from the app");
  return json({ ok: true, on });
}

/**
 * Ends this phone's session and starts a new one with the same label and first sign-in time, in the caller's
 * transaction. Null if it already ended. The account is locked first and the session claimed the way a refresh claims
 * it, so two taps at once can't each sign out the other's new session.
 */
async function rotateThisPhone(db: Queryable, userId: number, current: string) {
  await lockAccount(db, userId);
  const row = await db.get<{ label: string; created_at: number }>(
    "DELETE FROM sessions WHERE token_hash = ? AND user_id = ? AND kind = 'app' RETURNING label, created_at", current, userId);
  if (!row) return null;
  const tokens = await issueAppSession(userId, row.label, Number(row.created_at), db);
  return { tokens, fresh: readAccessToken(tokens.accessToken)!.session };
}

/** Longer than login reads (it reads the first 200 characters), so a longer new password could never sign in. */
const PASSWORD_MAX = 200;

/** The website's checks on a new password, in its order. Null when it may be used. */
async function newPasswordProblem(u: Pick<User, "name" | "email" | "handle">, next: string, confirm: unknown, old?: string) {
  if (next.length > PASSWORD_MAX) return fail(`Use a password of ${PASSWORD_MAX} characters or fewer.`, 400);
  if (old !== undefined && next === old) return fail("Pick a password you haven't used here.", 400);
  const strength = passwordStrength(next, [u.name, u.email, u.handle]);
  if (!strength.ok) return fail(strength.tip ?? "Choose a stronger password.", 400);
  if (confirm !== next) return fail("The two new passwords don't match.", 400);
  const leaked = await breachedError(next);
  return leaked ? fail(leaked, 400) : null;
}

/**
 * The new password goes in, every other device is signed out and this phone gets new tokens: all of it or none, so if a
 * step fails the old password and this phone's old tokens still work. A failing notice or log line afterwards is logged
 * and raised, never turned into an error, so this phone always gets its new tokens. An emailed code is used up before
 * this step, so if it fails the person asks for a new code.
 */
async function setPasswordAndRotate(u: Pick<User, "id" | "name" | "email" | "email_verified_at">, current: string, next: string, action: "password_changed" | "password_reset", detail: string) {
  const newHash = await hashPassword(next); // before the transaction, so the slow hash doesn't hold it open
  const phone = await sessionTx(async (db) => {
    const rotated = await rotateThisPhone(db, u.id, current);
    if (rotated) await savePassword(db, u.id, newHash, rotated.fresh);
    return rotated;
  });
  if (!phone) return fail("Sign in again.", 401);
  try {
    await audit(u.id, action, detail);
    await mailPasswordChanged(u);
  } catch (e) {
    console.error("[app-security] password changed, notice failed:", e instanceof Error ? e.message : "unknown");
    // Raised in Sentry too (fixed message, no person or body), so a missing notice can't pass unseen.
    await recordIncidentOnce("app-password-notice", 3_600_000, "server_error", "A password change's notice or account log line failed", "", "/api/v1/settings/security/password", { area: "app-security" });
  }
  return json({ ok: true, ...phone.tokens });
}

/**
 * Change password (Phase B), the website's changePassword rules in the same order: the hourly limit, the step-up with
 * the current password, then the new password's checks. Nothing changes until every check passes.
 */
export async function changeAppPassword(u: Pick<User, "id" | "name" | "email" | "handle" | "email_verified_at">, current: string, b: Record<string, unknown>) {
  if (!(await allow("password_change", String(u.id), 10, 3_600_000))) return tooMany();
  const old = text(b.current, PASSWORD_MAX);
  const next = typeof b.password === "string" ? b.password : "";
  const denied = await appStepUp(u.id, { password: old, code: b.code });
  if (denied) return denied;
  const problem = await newPasswordProblem(u, next, b.confirm, old);
  if (problem) return problem;
  return setPasswordAndRotate(u, current, next, "password_changed", "from the app");
}

/** Set-password codes per account an hour, and wrong codes per account an hour (on top of each code's own tries). */
const SET_CODES_PER_HOUR = 3;
const SET_GUESSES_PER_HOUR = 10;
const WAIT_EMAILS = "Too many codes. Try again in an hour.";

/**
 * Where a set-password code is kept: this sign-in on this phone. A token refresh keeps the account and the first sign-in
 * time, so the code survives it; another phone, browser or sign-in has a different one. Null if the session has ended.
 */
async function setPasswordKey(userId: number, current: string) {
  const row = await q.get<{ created_at: number }>("SELECT created_at FROM sessions WHERE token_hash = ? AND user_id = ? AND kind = 'app'", current, userId);
  return row ? `set-password:${userId}:${Number(row.created_at)}` : null;
}

/**
 * "Set a password", step 1: a 6-digit code to the account's own confirmed address, typed in on this phone. The limits
 * run first for every account; the code is made and sent after the answer, so the answer looks the same either way.
 */
export async function sendAppSetPasswordCode(u: Pick<User, "id" | "name" | "email" | "email_verified_at">, current: string) {
  if ((await recentCount("reset_email", u.email, 3_600_000)) >= EMAIL_HARD) return tooMany(WAIT_EMAILS);
  if (!(await allow("set_password_code", String(u.id), SET_CODES_PER_HOUR, 3_600_000))) return tooMany(WAIT_EMAILS);
  const where = await setPasswordKey(u.id, current);
  if (!where) return fail("Sign in again.", 401);
  if (u.email_verified_at) {
    afterResponse(async () => {
      if (await liveSignInCode(u.id, where)) return;
      if (!(await accountEmailAllowed())) return;
      const code = await storeSignInCode(u.id, where);
      if (!code) return;
      await record("reset_email", u.email);
      await sendMail({
        reserved: true,
        userId: u.id,
        audience: "receiver",
        to: u.email,
        secrets: [code],
        subject: `${code} is your FloorTest code to set a password`,
        body: `Hi ${greetName({ name: u.name, email_verified_at: u.email_verified_at })},\n\nYour code to set a password in the FloorTest app is:\n\n${code}\n\nIt works once, for 10 minutes, on the phone you asked for it on. Setting a password signs out every other device.\n\nIf you didn't ask for this, ignore this email. Nothing has changed.\n\n— FloorTest`,
      });
    }, "[app] set-password code email failed");
  }
  return json({ ok: true });
}

/**
 * "Set a password", step 2: the code and the new password. The guess limit runs first (the leaked-password check asks
 * an outside service), then the new password's checks, so a typo there never uses up the code, then the code itself.
 */
export async function setAppPasswordWithCode(u: Pick<User, "id" | "name" | "email" | "handle" | "email_verified_at">, current: string, b: Record<string, unknown>) {
  if (!(await allow("set_password_guess", String(u.id), SET_GUESSES_PER_HOUR, 3_600_000))) return tooMany("Too many tries. Try again in an hour.");
  const next = typeof b.password === "string" ? b.password : "";
  const problem = await newPasswordProblem(u, next, b.confirm);
  if (problem) return problem;
  const where = await setPasswordKey(u.id, current);
  if (!where) return fail("Sign in again.", 401);
  const code = text(b.code, 12).replace(/\D/g, "");
  // A typo of the wrong length is refused without using one of the code's tries.
  if (code.length !== 6) return fail(SET_CODE_FAILED, 403);
  const spent = await spendSignInCodeTelling(u.id, where, code);
  if (spent !== "ok") return fail(spent === "spent" ? SET_CODE_SPENT : SET_CODE_FAILED, 403);
  return setPasswordAndRotate(u, current, next, "password_reset", "with an email code, from the app");
}

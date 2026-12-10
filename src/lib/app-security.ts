import "server-only";
import { issueAppSession, readAccessToken } from "./app-auth";
import { fail, json } from "./api-v1";
import { audit } from "./audit";
import { recordIncidentOnce } from "./incidents";
import { now, q, type User } from "./db";
import { breachedError } from "./breached";
import { EMAIL_HARD } from "./email-request-limits";
import { changePasswordTo, mailPasswordChanged, mailResetLink } from "./password-reset";
import { passwordStrength } from "./password-strength";
import { allow, recentCount, record } from "./ratelimit";
import { listPasskeys, MAX_PASSKEYS } from "./passkeys";
import { DEVICE_SIGNOUT_BUCKET, DEVICE_SIGNOUTS_PER_HOUR, endSession, listSessions, revokeAllSessions, deviceId } from "./sessions";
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
  if (!(await endSession(u.id, id))) return fail(DEVICE_NOT_FOUND, 404);
  await audit(u.id, "signed_out", "one device, from the app");
  return json({ ok: true });
}

/**
 * Ends every other session (browsers, other phones, the ops area) and gives this phone new tokens, so a copy of its old
 * ones stops working too. The new session keeps the first sign-in time, so the 90-day limit still counts from it.
 */
export async function signOutOtherDevices(u: Pick<User, "id">, current: string) {
  // Claimed the way a refresh claims it, so two taps at once can't each sign out the other's new session.
  const row = await q.get<{ label: string; created_at: number }>(
    "DELETE FROM sessions WHERE token_hash = ? AND user_id = ? AND kind = 'app' RETURNING label, created_at",
    current,
    u.id,
  );
  if (!row) return fail("Sign in again.", 401);
  const tokens = await issueAppSession(u.id, row.label, Number(row.created_at));
  const fresh = readAccessToken(tokens.accessToken)!.session;
  const ended = await revokeAllSessions(u.id, { keep: fresh });
  await audit(u.id, "signed_out_others", `${ended} device${ended === 1 ? "" : "s"}, from the app`);
  return json({ ended, ...tokens });
}

/** Sign-in alerts: on needs nothing more; off needs the step-up (checked by the caller). */
export async function setAppSigninAlerts(u: Pick<User, "id">, on: boolean) {
  await q.run("UPDATE users SET signin_alerts = ? WHERE id = ?", on ? 1 : 0, u.id);
  await audit(u.id, on ? "signin_alerts_on" : "signin_alerts_off", "from the app");
  return json({ ok: true, on });
}

/** Ends this phone's session and starts a new one with the same label and first sign-in time. Null if it already ended. */
async function rotateThisPhone(userId: number, current: string) {
  const row = await q.get<{ label: string; created_at: number }>(
    "DELETE FROM sessions WHERE token_hash = ? AND user_id = ? AND kind = 'app' RETURNING label, created_at", current, userId);
  if (!row) return null;
  const tokens = await issueAppSession(userId, row.label, Number(row.created_at));
  return { tokens, fresh: readAccessToken(tokens.accessToken)!.session };
}

/** Longer than login reads (it reads the first 200 characters), so a longer new password could never sign in. */
const PASSWORD_MAX = 200;

/**
 * Change password (Phase B), the website's changePassword rules in the same order: the hourly limit, the step-up with
 * the current password, then the new password's checks. Every other device is signed out and this phone gets new tokens.
 * Nothing changes until every check passes; once the password has changed, a failing notice or log line is logged, never
 * turned into an error, so this phone always gets its new tokens.
 */
export async function changeAppPassword(u: Pick<User, "id" | "name" | "email" | "handle">, current: string, b: Record<string, unknown>) {
  if (!(await allow("password_change", String(u.id), 10, 3_600_000))) return tooMany();
  const old = text(b.current, PASSWORD_MAX);
  const next = typeof b.password === "string" ? b.password : "";
  const denied = await appStepUp(u.id, { password: old, code: b.code });
  if (denied) return denied;
  if (next.length > PASSWORD_MAX) return fail(`Use a password of ${PASSWORD_MAX} characters or fewer.`, 400);
  if (next === old) return fail("Pick a password you haven't used here.", 400);
  const strength = passwordStrength(next, [u.name, u.email, u.handle]);
  if (!strength.ok) return fail(strength.tip ?? "Choose a stronger password.", 400);
  if (b.confirm !== next) return fail("The two new passwords don't match.", 400);
  const leaked = await breachedError(next);
  if (leaked) return fail(leaked, 400);
  const phone = await rotateThisPhone(u.id, current);
  if (!phone) return fail("Sign in again.", 401);
  await changePasswordTo(u.id, next, phone.fresh);
  try {
    await audit(u.id, "password_changed", "from the app");
    await mailPasswordChanged(u);
  } catch (e) {
    console.error("[app-security] password changed, notice failed:", e instanceof Error ? e.message : "unknown");
    // Raised in Sentry too (fixed message, no person or body), so a missing notice can't pass unseen.
    await recordIncidentOnce("app-password-notice", 3_600_000, "server_error", "A password change's notice or account log line failed", "", "/api/v1/settings/security/password", { area: "app-security" });
  }
  return json({ ok: true, ...phone.tokens });
}

/** Reset emails per account an hour from the app, and the same per-address ceiling the website's form stops at. */
const APP_RESETS_PER_HOUR = 3;

/**
 * "Set a password": the website's reset link, sent only to the account's own confirmed address. The account holder is
 * signed in, so there's nothing to hide from them: past the limits they're told to wait, never shown a false "sent".
 */
export async function mailAppResetLink(u: Pick<User, "id" | "name" | "email" | "email_verified_at">) {
  if (!u.email_verified_at) return json({ ok: true });
  if ((await recentCount("reset_email", u.email, 3_600_000)) >= EMAIL_HARD) return tooMany("Too many emails to this address. Try again in an hour.");
  if (!(await allow("reset_account", String(u.id), APP_RESETS_PER_HOUR, 3_600_000))) return tooMany("Too many emails to this address. Try again in an hour.");
  await record("reset_email", u.email);
  await mailResetLink(u, u.email);
  return json({ ok: true });
}

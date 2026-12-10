import "server-only";
import { issueAppSession, readAccessToken } from "./app-auth";
import { fail, json } from "./api-v1";
import { audit } from "./audit";
import { now, q, type User } from "./db";
import { sendMail } from "./mail";
import { listPasskeys, MAX_PASSKEYS } from "./passkeys";
import { endSession, listSessions, revokeAllSessions, deviceId } from "./sessions";
import { stepUp } from "./step-up";

/**
 * The app's Sign-in and security screen (board #470, Phase A): the website's Security page rules, through the same
 * session, passkey and step-up code. Password, code and tokens are never logged or put in an answer they didn't come
 * from; failed checks give one answer whichever part was wrong.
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
export async function securityView(u: Pick<User, "id" | "email" | "totp_enabled_at" | "signin_alerts">, current: string | null) {
  const pending = await q.get<{ e: string | null }>("SELECT pending_email AS e FROM users WHERE id = ? AND pending_email_at > ?", u.id, now() - PENDING_EMAIL_MS);
  return {
    email: u.email,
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

/** The website's step-up (password, and the two-step or recovery code when it's on). Null when it passed. */
export async function appStepUp(userId: number, b: Record<string, unknown>): Promise<Response | null> {
  const denied = await stepUp(userId, text(b.password, 200), text(b.code, 40));
  if (!denied) return null;
  if (denied.startsWith("Too many")) {
    const r = fail(denied, 429, { retryAfter: 3600 });
    r.headers.set("Retry-After", "3600");
    return r;
  }
  return fail(STEP_UP_FAILED, 403);
}

/** A security notice that always goes, whatever the person's email choices (like the website's password notice). */
async function notice(u: Pick<User, "id" | "email" | "name">, subject: string, line: string) {
  await sendMail({
    userId: u.id,
    audience: "receiver",
    to: u.email,
    reserved: true,
    subject,
    body: `Hi ${u.name.split(/\s+/)[0]},\n\n${line}\n\nIf this wasn't you, reset your password now from the log-in page and contact us.\n\n— FloorTest`,
  });
}

/** Ends one of the account's own sessions by its device id; never this phone's. */
export async function signOutOneDevice(u: Pick<User, "id" | "email" | "name">, id: string, current: string | null) {
  if (!/^[a-f0-9]{32}$/.test(id)) return fail(DEVICE_NOT_FOUND, 404);
  if (current && id === deviceId(u.id, current)) return fail(USE_SIGN_OUT, 400);
  const device = (await listSessions(u.id, current)).find((s) => s.id === id)?.device ?? "A device";
  if (!(await endSession(u.id, id))) return fail(DEVICE_NOT_FOUND, 404);
  await audit(u.id, "signed_out", "one device, from the app");
  await notice(u, "A device was signed out of FloorTest", `${device} was just signed out of your FloorTest account from the FloorTest app.`);
  return json({ ok: true });
}

/**
 * Ends every other session (browsers, other phones, the ops area) and gives this phone new tokens, so a copy of its old
 * ones stops working too. The new session keeps the first sign-in time, so the 90-day limit still counts from it.
 */
export async function signOutOtherDevices(u: Pick<User, "id" | "email" | "name">, current: string) {
  const row = await q.get<{ label: string; created_at: number }>(
    "SELECT label, created_at FROM sessions WHERE token_hash = ? AND user_id = ? AND kind = 'app'",
    current,
    u.id,
  );
  if (!row) return fail("Sign in again.", 401);
  const tokens = await issueAppSession(u.id, row.label, Number(row.created_at));
  const fresh = readAccessToken(tokens.accessToken)!.session;
  // Everything but the new session goes, the old one for this phone included.
  const n = await revokeAllSessions(u.id, { keep: fresh });
  const ended = Math.max(0, n - 1);
  await audit(u.id, "signed_out_others", `${ended} device${ended === 1 ? "" : "s"}, from the app`);
  await notice(u, "Your other devices were signed out of FloorTest", "Every other device signed in to your FloorTest account was just signed out from the FloorTest app. The phone that did it stays signed in.");
  return json({ ended, ...tokens });
}

/** Sign-in alerts: on needs nothing more; off needs the step-up (checked by the caller) and sends a notice. */
export async function setAppSigninAlerts(u: Pick<User, "id" | "email" | "name">, on: boolean) {
  await q.run("UPDATE users SET signin_alerts = ? WHERE id = ?", on ? 1 : 0, u.id);
  await audit(u.id, on ? "signin_alerts_on" : "signin_alerts_off", "from the app");
  if (!on) await notice(u, "Sign-in alerts were turned off", "Sign-in alerts for your FloorTest account were just turned off from the FloorTest app. You won't get an email when someone signs in.");
  return json({ ok: true, on });
}

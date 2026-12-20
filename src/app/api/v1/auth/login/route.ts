import { asText } from "@/lib/clean-text";
import { audit } from "@/lib/audit";
import { hashPassword, verifyPassword, upgradePasswordHash } from "@/lib/auth";
import { issueAppSession } from "@/lib/app-auth";
import { fail, json, readJsonObject, V1_MAX_BODY } from "@/lib/api-v1";
import { q } from "@/lib/db";
import { HUMAN_CHECK_AFTER, HUMAN_MESSAGE, humanCheck, recentFailures } from "@/lib/human-check";
import { record, requestIp } from "@/lib/ratelimit";
import { appSignInAlert, checkSecondFactor } from "@/lib/security";
import { normalEmail } from "@/lib/email-normal";
import { afterRightPassword, claimTry, holdAnswer, loginLocked, passwordHold, recordLoginFailure } from "@/lib/login-limits";
import { alertGuessedAccount } from "@/lib/login-alert";
import { guardTwoStep } from "@/lib/two-step-limits";
import { isDeviceId, sendAppCode } from "@/lib/app-email-code";

export const runtime = "nodejs";

const DUMMY = hashPassword("timing-equaliser");

/**
 * App sign-in: { email, password, code?, humanToken?, device?, deviceId? } → { accessToken, refreshToken, expiresIn }.
 * The same rules as the website, sharing its counters and holds (lib/login-limits): one message for any wrong detail,
 * the growing holds on this email from this connection (`holdLeft`, `holdFinal`), the human check after 3 wrong tries
 * (`needsHuman`), the per-connection stop, and the two-step code when it's on (`needsCode`). An unconfirmed email gets
 * `needsVerify` and an emailed code instead of tokens (send `deviceId`, the install's 32-character id).
 */
export async function POST(req: Request) {
  const b = await readJsonObject(req, V1_MAX_BODY);
  // Refused before anything is counted: a request that arrived broken isn't a wrong password.
  if (b === "too big") return fail("That's too much to send.", 413);
  if (!b) return fail("Bad request", 400);
  const email = normalEmail(asText(b.email)).slice(0, 200);
  const password = asText(b.password).slice(0, 200);
  const ip = await requestIp();
  const hold = await passwordHold("login", email, ip);
  if (hold) {
    const a = holdAnswer(hold);
    return fail(a.error, 429, { holdLeft: a.holdLeft, holdFinal: a.holdFinal });
  }
  const locked = await loginLocked(email, ip);
  if (locked) return fail(locked === "connection" ? "Too many attempts from this connection. Wait 15 minutes, or reset your password." : "Too many attempts. Wait 15 minutes, or reset your password.", 429);
  const failures = await recentFailures("login_fail_email", "login_fail_ip", email, ip);
  const form = new FormData();
  form.set("cf-turnstile-response", asText(b.humanToken));
  if (!(await humanCheck(failures, form, ip)).ok) return fail(HUMAN_MESSAGE, 403, { needsHuman: true });
  // Counted before the password is checked, so tries at the same moment can't all get through; handed back if it's right.
  const attempt = await claimTry("login", email, ip);
  if (attempt.hold) {
    const a = holdAnswer(attempt.hold);
    return fail(a.error, 429, { holdLeft: a.holdLeft, holdFinal: a.holdFinal });
  }
  const u = await q.get<{ id: number; password_hash: string; suspended_at: number | null; totp_enabled_at: number | null; email_verified_at: number | null }>(
    "SELECT id, password_hash, suspended_at, totp_enabled_at, email_verified_at FROM users WHERE email = ?",
    email,
  );
  const ok = await verifyPassword(password, u?.password_hash ?? (await DUMMY));
  if (!u || !ok) {
    const started = await recordLoginFailure(email, ip);
    if (started) {
      alertGuessedAccount(email, started);
      const a = holdAnswer(started);
      return fail(a.error, 429, { holdLeft: a.holdLeft, holdFinal: a.holdFinal });
    }
    return fail("Email or password is incorrect.", 401, { needsHuman: failures + 1 >= HUMAN_CHECK_AFTER });
  }
  await afterRightPassword("login", email, ip, attempt);
  if (u.suspended_at) return fail("This account is suspended.", 403);
  await upgradePasswordHash(u.id, password, u.password_hash);
  let how = "password";
  if (u.totp_enabled_at) {
    const code = asText(b.code).trim().slice(0, 20);
    if (!code) return fail("Enter the code from your authenticator app.", 401, { needsCode: true });
    // Wrong codes get growing holds per account, shared with the website's two-step page and ops (lib/two-step-limits).
    const tried = await guardTwoStep(u.id, () => checkSecondFactor(u.id, code));
    if ("held" in tried) return fail(tried.held.error, 429, { holdLeft: tried.held.holdLeft, needsCode: true });
    if ("wrong" in tried) {
      await record("login_fail_ip", ip);
      await record("login_fail_email", email);
      return fail("That code didn't work.", 401, { needsCode: true });
    }
    how = tried.result === "code" ? "password and two-step" : "password and recovery code";
  }
  // No app tokens for an unconfirmed email (board #122): a code goes to the inbox, for this install only, and
  // /api/v1/auth/verify turns it into tokens. Nobody is locked out: whoever can read the inbox gets in.
  if (!u.email_verified_at) {
    if (!isDeviceId(b.deviceId)) return fail("Update the app to confirm your email.", 403, { needsVerify: true });
    sendAppCode(u.id, b.deviceId, ip);
    return fail("Confirm your email: we've sent you a 6-digit code.", 403, { needsVerify: true });
  }
  const tokens = await issueAppSession(u.id, asText(b.device ?? "FloorTest app").slice(0, 100));
  await audit(u.id, "signed_in", "with the app");
  await appSignInAlert(u.id, how);
  return json(tokens);
}

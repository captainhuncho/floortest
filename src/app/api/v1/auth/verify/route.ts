import { asText } from "@/lib/clean-text";
import { audit } from "@/lib/audit";
import { body, fail, json } from "@/lib/api-v1";
import { isDeviceId, spendAppCode } from "@/lib/app-email-code";
import { issueAppSession } from "@/lib/app-auth";
import { now, q } from "@/lib/db";
import { normalEmail } from "@/lib/email-normal";
import { sendWelcome } from "@/lib/onboarding";
import { claim, handBack, requestIp } from "@/lib/ratelimit";
import { CODE_TRIES } from "@/lib/sign-in-code";

export const runtime = "nodejs";

const HOUR = 3_600_000;
/** Code tries from one connection in an hour, every email together; and per email, every install together. */
export const APP_VERIFY_CAPS = { ipHour: 30, emailHour: CODE_TRIES * 3, emailDay: 30 } as const;
/** One answer for a wrong, used-up, expired or missing code, whether or not the email has an account. */
const CODE_FAILED = "That code didn't work or has expired. Sign in again for a new code.";

/**
 * { email, code, deviceId, device? } → { accessToken, refreshToken, expiresIn }. The code emailed after an app sign-up or
 * an app sign-in to an unconfirmed email, on this install only: it confirms the email and signs the person in.
 */
export async function POST(req: Request) {
  const b = await body(req);
  const email = normalEmail(asText(b.email)).slice(0, 200);
  const code = asText(b.code).replace(/\D/g, "").slice(0, 6);
  if (!isDeviceId(b.deviceId)) return fail(CODE_FAILED, 401);
  if ((await claim("app_verify_ip", await requestIp(), APP_VERIFY_CAPS.ipHour, HOUR)) === null)
    return fail("Too many codes tried from this connection. Try again in an hour.", 429);
  // Takes its place in the email's hourly count before anything is compared; handed back when it's right.
  const guess = await claim("app_verify_email", email, APP_VERIFY_CAPS.emailHour, HOUR);
  if (guess === null) return fail("Too many wrong codes for this email. Try again in an hour.", 429);
  const today = await claim("app_verify_email_day", email, APP_VERIFY_CAPS.emailDay, 24 * HOUR);
  if (today === null) {
    await handBack(guess);
    return fail("Too many wrong codes for this email. Try again tomorrow.", 429);
  }
  const user = await q.get<{ id: number; suspended_at: number | null; email_verified_at: number | null }>("SELECT id, suspended_at, email_verified_at FROM users WHERE email = ?", email);
  // Run for a missing account too, so the time taken doesn't tell the two apart.
  const ok = await spendAppCode(user?.id ?? 0, b.deviceId, code);
  if (!user || !ok) return fail(CODE_FAILED, 401);
  await handBack(guess, today);
  if (user.suspended_at) return fail("This account is suspended.", 403);
  if (!user.email_verified_at) {
    await q.run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), email_verify_token = NULL WHERE id = ?", now(), user.id);
    await sendWelcome(user.id);
  }
  const tokens = await issueAppSession(user.id, asText(b.device ?? "FloorTest app").slice(0, 100));
  await audit(user.id, "signed_in", "with the app, email confirmed by code");
  return json(tokens);
}

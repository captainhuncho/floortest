import { asText } from "@/lib/clean-text";
import { body, fail, json } from "@/lib/api-v1";
import { isDeviceId } from "@/lib/app-email-code";
import { normalEmail } from "@/lib/email-normal";
import { emailRequestBlocked } from "@/lib/email-request-limits";
import { appLoginDevice, emailLoginCode, makePass } from "@/lib/login-code";
import { afterResponse } from "@/lib/mail";
import { requestIp } from "@/lib/ratelimit";

export const runtime = "nodejs";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Sign in with an emailed code, step 1 (board #150): { email, deviceId, humanToken? } → { pass }. The website's /login/code
 * rules (lib/login-code, lib/email-request-limits). The answer is the same whether or not the email has an account.
 */
export async function POST(req: Request) {
  const b = await body(req);
  const email = normalEmail(asText(b.email)).slice(0, 200);
  if (!EMAIL.test(email)) return fail("Enter the email you signed up with.", 400);
  if (!isDeviceId(b.deviceId)) return fail("Update the app to sign in with a code.", 400);
  const ip = await requestIp();
  const form = new FormData();
  form.set("cf-turnstile-response", asText(b.humanToken).slice(0, 2048));
  const blocked = await emailRequestBlocked("login_code", email, ip, form);
  if (blocked) return blocked.challenge ? fail(blocked.error, 403, { needsHuman: true }) : fail(blocked.error, 429);
  const device = appLoginDevice(b.deviceId);
  afterResponse(() => emailLoginCode(email, device, "app"), "[login] app sign-in code email failed");
  return json({ pass: makePass(email, device) });
}

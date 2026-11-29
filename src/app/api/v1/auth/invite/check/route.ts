import { fail, json, readJsonObject } from "@/lib/api-v1";
import { isDeviceId } from "@/lib/app-email-code";
import { countInviteFail, INVITE_LOCKED, INVITE_ONLY, inviteLocked } from "@/lib/create-account";
import { normalEmail } from "@/lib/email-normal";
import { resolveInvite } from "@/lib/invites";
import { allow, requestIp } from "@/lib/ratelimit";
import { switchOn } from "@/lib/switches";

import { APP_INVITE_MAX, APP_SIGNUP_CAPS } from "../../signup/route";

export const runtime = "nodejs";

const DAY = 24 * 3_600_000;
const MAX_BODY = 2048;
const UPDATE_APP = "Update the app to sign up.";

/**
 * App "is this invite mine?" before the sign-up form (board #179): { invite, email, deviceId } → 200 { ok: true }.
 * It only asks the website's invite rules (src/lib/invites.ts) and makes, uses and confirms nothing. It shares the
 * app sign-up caps and the website's wrong-invite count and lockout, so checking first never adds tries. A wrong
 * code, a wrong email, a used or an expired invite all get the same words, whether or not the email has an account.
 * Team invites aren't read here: those finish on the website.
 */
export async function POST(req: Request) {
  const b = await readJsonObject(req, MAX_BODY);
  if (b === "too big") return fail("That request is too big.", 413);
  if (!b || !isDeviceId(b.deviceId)) return fail(UPDATE_APP, 400);
  const email = normalEmail(String(typeof b.email === "string" ? b.email : "").trim().slice(0, 200));
  const invite = typeof b.invite === "string" ? b.invite.trim().slice(0, APP_INVITE_MAX) : "";
  // No email: nothing to look up, and no cap or count is spent on an empty key.
  if (!email) return fail(INVITE_ONLY, 400);
  const ip = await requestIp();
  if (!(await allow("app_signup_ip", ip, APP_SIGNUP_CAPS.ipDay, DAY))) return fail("Too many sign-ups from this connection. Try again tomorrow.", 429);
  if (!(await allow("app_signup_email", email, APP_SIGNUP_CAPS.emailDay, DAY))) return fail("Too many tries with this email. Try again tomorrow.", 429);
  // Open sign-up: any invite works, so there is nothing to look up or count.
  if (await switchOn("open_signup").catch(() => false)) return json({ ok: true });
  if (await inviteLocked(email, ip)) return fail(INVITE_LOCKED, 429);
  const r = await resolveInvite(invite, email, false);
  if (!r.valid) {
    await countInviteFail(email, ip);
    return fail(INVITE_ONLY, 400);
  }
  return json({ ok: true });
}

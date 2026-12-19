import { asText, cleanText } from "@/lib/clean-text";
import { body, fail, json } from "@/lib/api-v1";
import { appEmailSlot, isDeviceId, sendAppCode } from "@/lib/app-email-code";
import { hashPassword } from "@/lib/auth";
import { breachedError } from "@/lib/breached";
import { createAccount, INVITE_ONLY, TAKEN } from "@/lib/create-account";
import { newEmail } from "@/lib/email-normal";
import { passwordStrength } from "@/lib/password-strength";
import { allow, claim, handBack, requestIp } from "@/lib/ratelimit";
import { switchOn } from "@/lib/switches";

export const runtime = "nodejs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The app has no bot check (owner, B1), so its own caps sit in front of the website's: per connection, per email, and in all. */
export const APP_SIGNUP_CAPS = { ipDay: 5, emailDay: 3, allDay: 50 } as const;
/** Longest invite code read from the app; longer input is cut, never logged. */
export const APP_INVITE_MAX = 100;
/** One reply for a new account and for an email that already has one, so sign-up never says who has an account. */
const CHECK_EMAIL = { verify: true, message: "Check your email for a 6-digit code to finish signing up." };

const text = (v: unknown, max: number) => asText(v).trim().slice(0, max);

/**
 * Whether the app may offer sign-up without an invite (board #179): { open }. The same for everyone; a failed read
 * says closed, as the app assumes.
 */
export async function GET() {
  const open = await switchOn("open_signup").catch(() => false);
  return json({ open });
}

/**
 * App sign-up: { firstName, lastName, email, password, handle, name?, agree, tz?, kind?, updates?, offers?, invite?,
 * deviceId } → 202 { verify: true }. The website's createAccount does every check and makes the account (one path),
 * the invite included; no tokens come back, even when the invite confirms the email. The emailed code, through
 * /api/v1/auth/verify on this install, is what signs the person in.
 */
export async function POST(req: Request) {
  const b = await body(req);
  if (b.agree !== true) return fail("Please confirm you're 18 or over and agree to the Terms to create an account.", 400);
  if (!isDeviceId(b.deviceId)) return fail("Update the app to sign up.", 400);
  const email = newEmail(b.email) ?? "";
  const ip = await requestIp();
  // Before any check that touches an account, a row or an email.
  if (!(await allow("app_signup_ip", ip, APP_SIGNUP_CAPS.ipDay, DAY))) return fail("Too many sign-ups from this connection. Try again tomorrow.", 429);
  if (!email && asText(b.email).trim()) return fail("Enter a valid email.", 400);
  if (!(await allow("app_signup_email", email, APP_SIGNUP_CAPS.emailDay, DAY))) return fail("Too many tries with this email. Try again tomorrow.", 429);
  // While sign-up is invite-only, a try with no invite answers here, the same words as the website; one with an
  // invite goes to createAccount, which counts a wrong one and applies the lockout (board #179). Only the personal
  // invite field is passed: never "team" or a proven email, so team invites finish on the website.
  const invite = typeof b.invite === "string" ? b.invite.trim().slice(0, APP_INVITE_MAX) : "";
  if (!invite && !(await switchOn("open_signup").catch(() => false))) return fail(INVITE_ONLY, 400);
  const firstName = cleanText(b.firstName, 60);
  const lastName = cleanText(b.lastName, 60);
  const handle = asText(b.handle).trim().toLowerCase();
  const name = cleanText(b.name, 80) || handle;
  const password = asText(b.password).slice(0, 200);
  if (!password) return fail("Choose a password.", 400);
  const strength = passwordStrength(password, [name, firstName, lastName, email, handle]);
  if (!strength.ok) return fail(strength.tip ?? "Choose a stronger password.", 400);
  const leaked = await breachedError(password);
  if (leaked) return fail(leaked, 400);
  // createAccount reads the same fields the website's form sends.
  const form = new FormData();
  form.set("agree", "on");
  form.set("tz", text(b.tz, 64));
  form.set("source", "app");
  if (invite) form.set("invite", invite);
  if (typeof b.kind === "string") form.set("kind", b.kind);
  if (b.updates === true) form.set("updates", "on");
  if (b.offers === true) form.set("offers", "on");
  // The shared daily cap counts only sign-ups that got this far, and gives the slot back when one is refused.
  const slot = await claim("app_signup_all", "all", APP_SIGNUP_CAPS.allDay, DAY);
  if (slot === null) return fail("Sign-up is busy right now. Try again later.", 429);
  const r = await createAccount(form, { email, firstName, lastName, handle, name, passwordHash: await hashPassword(password), verified: false }, { noticeBudget: appEmailSlot });
  // An email that already has an account gets the same reply as a new one; its owner gets the quiet note instead.
  if ("error" in r) {
    if (r.error === TAKEN) return json(CHECK_EMAIL, 202);
    await handBack(slot);
    return fail(r.error, 400);
  }
  sendAppCode(r.id, b.deviceId, ip);
  return json(CHECK_EMAIL, 202);
}

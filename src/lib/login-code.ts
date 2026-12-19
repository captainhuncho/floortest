import "server-only";
import crypto from "node:crypto";
import { signInAccountByEmail } from "@/lib/account-deletion";
import { hashPassword } from "@/lib/auth";
import { now, q } from "@/lib/db";
import { accountEmailAllowed } from "@/lib/email-budget";
import { EMAIL_CEILING } from "@/lib/email-request-limits";
import { env } from "@/lib/env";
import { APP_URL, greetName, sendMail } from "@/lib/mail";
import { sendWelcome } from "@/lib/onboarding";
import { claim, handBack } from "@/lib/ratelimit";
import { revokeAllSessions } from "@/lib/sessions";
import { CODE_MS, CODE_TRIES, spendSignInCode, storeSignInCode } from "@/lib/sign-in-code";

// "Sign in with an emailed code", shared by the website's /login/code and the app (board #150), moved here from
// src/app/(auth)/actions.ts so both use the same pass, the same guess limits and the same first-code reset. Each caller
// keeps its own transport (cookies on the website, the request body in the app) and its own request limits call.

const HOUR = 3_600_000;

/** One answer for a wrong, used-up or missing code, whether or not the email has an account (sign-in audit M3). */
export const CODE_FAILED = "That code didn't work or has expired. Check the latest email, or ask for a new code.";
/**
 * Wrong codes for one email in an hour, from every browser together (Safety, 7 Nov): each browser's code has its own five
 * tries, so without this a guesser could ask for code after code. Past it, code sign-in for that email pauses; password
 * and passkey still work. Keyed on the email, not the account, so it looks the same whether or not there is one.
 * Set to five tries for each of the most requests one address can get in an hour (owner, 7 Nov), so pausing it costs a
 * stranger as many requests and solved human checks as the request ceiling itself, never a handful.
 */
const CODE_GUESSES_AN_HOUR = CODE_TRIES * EMAIL_CEILING;
export const CODES_PAUSED = "Too many wrong codes for this email. Try again in an hour, reset your password, or log in with your password or a passkey.";
/** Code tries from one connection in an hour, for every email together: one connection can't pause code sign-in for many addresses. */
const CODE_TRIES_PER_IP = 30;
export const CODE_TRIES_IP_PAUSED = "Too many codes tried from this connection. Try again in an hour, or log in with your password or a passkey.";
export const CODE_TOO_LONG = "That took too long. Ask for a new code.";

/** App sign-in codes are stored apart from the app's email-confirmation codes, so one can never be spent as the other. */
export const appLoginDevice = (deviceId: string) => `app-login:${deviceId}`;

/**
 * Proof that this browser (or app install) asked for a code for this email in the last 10 minutes (Safety, 7 Nov): the
 * time, and an HMAC on the app secret over email, device and time. Without it, anyone could send an email and device by
 * hand and spend an address's wrong-code allowance without ever asking for a code (or passing the human check). Given for
 * every request, account or not, so it tells nothing.
 */
const passMac = (email: string, device: string, t: number) => crypto.createHmac("sha256", env.secret).update(`code-pass:${email}|${device}|${t}`).digest("base64url");
export const makePass = (email: string, device: string, t = now()) => `${t}.${passMac(email, device, t)}`;
/** The pass's time when it is genuine, for this email and device, and under 10 minutes old; otherwise null. */
export function passTime(pass: string, email: string, device: string): number | null {
  const [ts, mac] = pass.split(".");
  const t = Number(ts);
  if (!/^\d{13}$/.test(ts ?? "") || !mac || now() - t > CODE_MS || t > now() + 60_000) return null;
  const want = Buffer.from(passMac(email, device, t));
  const got = Buffer.from(mac);
  return got.length === want.length && crypto.timingSafeEqual(got, want) ? t : null;
}

/**
 * Looks the email up and sends this device a code. Run it after the answer has gone back, so how long the request takes
 * never shows whether the address has an account (sign-in audit M2). The code is this device's alone: a new one here
 * replaces only this device's. `where` is the wording in the email ("browser" on the website, "app" in the app).
 */
export async function emailLoginCode(email: string, device: string, where: "browser" | "app") {
  // On the website a switched-off (deleted) account may still get a code inside its 14 days: signing in there is how it
  // is restored. The app can't restore one and refuses its code, so it gets no email at all (Safety P3, 27 Nov). The
  // caller's answer is the same either way: it is sent before this runs.
  const user =
    where === "app"
      ? await q.get<{ id: number; name: string; email_verified_at: number | null }>("SELECT id, name, email_verified_at FROM users WHERE email = ? AND suspended_at IS NULL", email)
      : await signInAccountByEmail(email);
  if (!user || !(await accountEmailAllowed())) return;
  const code = await storeSignInCode(user.id, device);
  if (!code) return;
  const place = where === "app" ? "in the FloorTest app on the device you asked for it on" : "in the browser you asked for it in";
  await sendMail({
    reserved: true,
    userId: user.id,
    audience: "receiver",
    to: email,
    secrets: [code],
    subject: `${code} is your FloorTest sign-in code`,
    body: `Hi ${greetName(user)},\n\nYour sign-in code is:\n\n${code}\n\nIt works once, for 10 minutes, ${place}. If you didn't try to sign in, ignore this email. Nobody can get in without the code.\n\n— FloorTest`,
  });
}

export type CodeUser = { id: number; suspended_at: number | null; email_verified_at: number | null };
export type CodeCheck = { user: CodeUser } | { error: string; limited: boolean };

/**
 * Checks and uses up the code for this email and device, given the pass from the request. Every limit is claimed before
 * anything is compared. `limited` marks the answers that are a pause rather than a wrong code.
 */
export async function checkLoginCode(email: string, device: string, pass: string, rawCode: string, ip: string): Promise<CodeCheck> {
  // Nothing is counted until the pass proves this device asked for a code for this email in the last 10 minutes; a
  // hand-made or old one gets the same answer as a timed-out one, whether or not the email has an account.
  const t = passTime(pass, email, device);
  if (t === null) return { error: CODE_TOO_LONG, limited: false };
  const code = rawCode.replace(/\D/g, "").slice(0, 6);
  if ((await claim("login_code_verify_ip", ip, CODE_TRIES_PER_IP, HOUR)) === null) return { error: CODE_TRIES_IP_PAUSED, limited: true };
  // Five tries per code request on this device, account or not: more needs another request, which meets the human check.
  const thisPass = crypto.createHash("sha256").update(`${email}|${device}|${t}`).digest("hex");
  if ((await claim("login_code_guess_pass", thisPass, CODE_TRIES, HOUR)) === null) return { error: CODE_FAILED, limited: false };
  // This try takes its place in the email's hourly count before anything is compared, and is handed back if it turns out
  // right, so parallel guesses from many devices can't all slip under the cap.
  const guess = await claim("login_code_guess", email, CODE_GUESSES_AN_HOUR, HOUR);
  if (guess === null) return { error: CODES_PAUSED, limited: true };
  const user = await q.get<CodeUser>("SELECT id, suspended_at, email_verified_at FROM users WHERE email = ?", email);
  // Counted, compared and used up in the shared store; run for a missing account too, so the time taken doesn't tell.
  const ok = await spendSignInCode(user?.id ?? 0, device, code);
  if (!user || !ok) return { error: CODE_FAILED, limited: false };
  await handBack(guess);
  return { user };
}

/**
 * Receiving the code proves the address is theirs. The account was never confirmed, so whoever created it may not be
 * this person (someone can sign up with another's email and wait). Reset what the creator set up: sign out every other
 * session, replace the password with an unusable one, turn off two-factor and remove any passkeys. The owner sets their own.
 */
export async function confirmOnFirstCode(userId: number) {
  await q.tx(async (db) => {
    await db.run(
      "UPDATE users SET email_verified_at = ?, password_hash = ?, totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL, recovery_codes = '[]' WHERE id = ?",
      now(),
      await hashPassword(crypto.randomBytes(32).toString("base64url")),
      userId,
    );
    await db.run("DELETE FROM passkeys WHERE user_id = ?", userId);
    await revokeAllSessions(userId, { db });
  });
  const u = await q.get<{ email: string; name: string; email_verified_at: number | null }>("SELECT email, name, email_verified_at FROM users WHERE id = ?", userId);
  if (u)
    await sendMail({
      reserved: true,
      userId,
      audience: "receiver",
      to: u.email,
      subject: "Your email is confirmed: set a password",
      body: `Hi ${greetName({ name: u.name, email_verified_at: u.email_verified_at })},\n\nYou've confirmed your email by signing in with a code. To keep your account yours, we signed out every other device and cleared any password, two-factor sign-in or passkey set before the email was confirmed.\n\nTo set your own password, use "Forgot your password?" on the log-in page: ${APP_URL}/forgot\n\n— FloorTest`,
    });
  await sendWelcome(userId);
}

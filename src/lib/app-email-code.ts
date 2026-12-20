import "server-only";
import { q } from "@/lib/db";
import { accountEmailAllowed } from "@/lib/email-budget";
import { afterResponse, greetName, sendMail } from "@/lib/mail";
import { MAIL_LIMITS, MAIL_RESERVED_SHARE } from "@/lib/mail-quota";
import { allow } from "@/lib/ratelimit";
import { DEVICE, liveSignInCode, spendSignInCode, storeSignInCode } from "@/lib/sign-in-code";

/**
 * The app's email confirmation (board #122): a 6-digit code, emailed after an app sign-up or an app sign-in to an
 * unconfirmed email, that only the app install that asked for it can use. App codes are stored under "app:" plus the
 * install's id, a key no browser can ask for (browser ids can't contain ":"), so a code here always means the
 * password (and two-step, if on) was given on this install and the person can read the inbox.
 */
export const isDeviceId = (v: unknown): v is string => typeof v === "string" && DEVICE.test(v);
const key = (deviceId: string) => `app:${deviceId}`;

const HOUR = 3_600_000;
/**
 * Confirmation emails (board #122 review): a live code is never replaced, and sends are capped per account, per
 * connection and in all. The daily total stays within half the share of the mail limit kept for account emails, so app
 * sign-ups can never use up what sign-in codes and resets rely on.
 */
export const APP_CODE_CAPS = {
  hour: 3,
  day: 10,
  ipDay: 10,
  allDay: Math.max(10, Math.floor((MAIL_LIMITS.day * MAIL_RESERVED_SHARE) / 2)),
} as const;

/**
 * Takes one of the day's app email slots (confirmation codes and the "someone tried to sign up with your email"
 * heads-up from the app share it). False once the day's total is used.
 */
export const appEmailSlot = () => allow("app_code_all", "all", APP_CODE_CAPS.allDay, 24 * HOUR);

/**
 * Stores a code for this install and emails it, after the answer has gone back so timing tells nothing. Nothing is sent
 * while this install still has a live code (it keeps its tries), or past the caps for the account, the connection
 * (`ip`, read by the route while the request is live) or all app confirmations.
 */
export function sendAppCode(userId: number, deviceId: string, ip: string) {
  afterResponse(async () => {
    if (await liveSignInCode(userId, key(deviceId))) return;
    const u = await q.get<{ email: string; name: string }>("SELECT email, name FROM users WHERE id = ?", userId);
    if (!u) return;
    if (!(await allow("app_code_hour", String(userId), APP_CODE_CAPS.hour, HOUR))) return;
    if (!(await allow("app_code_day", String(userId), APP_CODE_CAPS.day, 24 * HOUR))) return;
    if (!(await allow("app_code_ip", ip, APP_CODE_CAPS.ipDay, 24 * HOUR))) return;
    if (!(await appEmailSlot())) return;
    if (!(await accountEmailAllowed())) return;
    const code = await storeSignInCode(userId, key(deviceId));
    if (!code) return;
    await sendMail({
      reserved: true,
      userId,
      audience: "receiver",
      to: u.email,
      secrets: [code],
      subject: `${code} is your FloorTest confirmation code`,
      body: `Hi ${greetName({ name: u.name, email_verified_at: null })},\n\nYour code to confirm this email in the FloorTest app is:\n\n${code}\n\nIt works once, for 10 minutes, in the app you asked for it in. If you didn't sign up or sign in, ignore this email.\n\n— FloorTest`,
    });
  }, "[app] confirmation code email failed");
}

/** Checks and uses up this install's code; userId 0 for an email with no account runs the same query. */
export const spendAppCode = (userId: number, deviceId: string, code: string) => spendSignInCode(userId, key(deviceId), code);

import "server-only";
import { q } from "@/lib/db";
import { accountEmailAllowed } from "@/lib/email-budget";
import { afterResponse, sendMail } from "@/lib/mail";
import { DEVICE, spendSignInCode, storeSignInCode } from "@/lib/sign-in-code";

/**
 * The app's email confirmation (board #122): a 6-digit code, emailed after an app sign-up or an app sign-in to an
 * unconfirmed email, that only the app install that asked for it can use. App codes are stored under "app:" plus the
 * install's id, a key no browser can ask for (browser ids can't contain ":"), so a code here always means the
 * password (and two-step, if on) was given on this install and the person can read the inbox.
 */
export const isDeviceId = (v: unknown): v is string => typeof v === "string" && DEVICE.test(v);
const key = (deviceId: string) => `app:${deviceId}`;

/** Stores a code for this install and emails it, after the answer has gone back so timing tells nothing. */
export function sendAppCode(userId: number, deviceId: string) {
  afterResponse(async () => {
    const u = await q.get<{ email: string; name: string }>("SELECT email, name FROM users WHERE id = ?", userId);
    if (!u || !(await accountEmailAllowed())) return;
    const code = await storeSignInCode(userId, key(deviceId));
    if (!code) return;
    await sendMail({
      reserved: true,
      userId,
      audience: "receiver",
      to: u.email,
      secrets: [code],
      subject: `${code} is your FloorTest confirmation code`,
      body: `Hi ${u.name.split(/\s+/)[0]},\n\nYour code to confirm this email in the FloorTest app is:\n\n${code}\n\nIt works once, for 10 minutes, in the app you asked for it in. If you didn't sign up or sign in, ignore this email.\n\n— FloorTest`,
    });
  }, "[app] confirmation code email failed");
}

/** Checks and uses up this install's code; userId 0 for an email with no account runs the same query. */
export const spendAppCode = (userId: number, deviceId: string, code: string) => spendSignInCode(userId, key(deviceId), code);

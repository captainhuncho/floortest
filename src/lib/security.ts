import "server-only";
import { accountEmailAllowed } from "./email-budget";
import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { issueRestoreTicket, RESTORE_COOKIE, RESTORE_TICKET_MS, restorable } from "./account-deletion";
import { audit } from "./audit";
import { createSession } from "./auth";
import { now, q } from "./db";
import { env } from "./env";
import { APP_URL, greetName, sendMail } from "./mail";
import { requestIp } from "./ratelimit";
import { matchRecovery, openSecret, verifyTotp } from "./totp";
import { hashToken } from "./token-hash";

import { deviceLabel } from "./device-label";
export { deviceLabel };

/** The last step of every sign-in: session, audit trail, and the optional alert email. */
export async function finishSignIn(userId: number, how: "password" | "two-factor" | "recovery code" | "reset" | "email code" | "Google" | "passkey" | "passkey as two-step") {
  // A switched-off (deleted) account inside its 14 days gets no session: this sign-in only opens the restore page.
  const restoring = await restorable(userId);
  // Every sign-in path checks this first; here too, so a switched-off account never gets a session (Safety, 15 Nov).
  if (!restoring && (await q.get("SELECT 1 AS ok FROM users WHERE id = ? AND suspended_at IS NOT NULL", userId))) redirect("/login");
  if (!restoring) await createSession(userId);
  await audit(userId, "signed_in", `${how === "password" ? "" : `with ${how}`}${restoring ? " (to restore)" : ""}`.trim());
  try {
    await signInAlert(userId, how);
  } finally {
    if (restoring) {
      (await cookies()).set(RESTORE_COOKIE, await issueRestoreTicket(userId), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/restore", maxAge: RESTORE_TICKET_MS / 1000 });
      redirect("/restore");
    }
  }
}

/**
 * The app's sign-ins (password or emailed code, with or without two-step) send the same alert as the website, through
 * the same mail budget. The device is fixed text: the app's own label comes from the request, so it never goes in an
 * email. A failed email never blocks the sign-in.
 */
export async function appSignInAlert(userId: number, how: string) {
  try {
    await signInAlert(userId, how, "FloorTest app");
  } catch (e) {
    console.error("[security] couldn't send an app sign-in alert", e instanceof Error ? e.message : "unknown error");
  }
}

async function signInAlert(userId: number, how: string, fixedDevice?: string) {
  const u = await q.get<{ email: string; name: string; tz: string; signin_alerts: number; email_verified_at: number | null }>(
    "SELECT email, name, tz, signin_alerts, email_verified_at FROM users WHERE id = ?",
    userId,
  );
  if (!u?.signin_alerts) return;
  const device = fixedDevice ?? deviceLabel((await headers()).get("user-agent") ?? "");
  const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: u.tz || "UTC" }).format(now());
  const ip = await requestIp();
  await sendMail({
    userId,
    audience: "receiver",
    to: u.email,
    reserved: true,
    subject: "New sign-in to FloorTest",
    body: [
      `Hi ${greetName({ name: u.name, email_verified_at: u.email_verified_at })},`,
      "",
      `Your FloorTest account was just signed in to.`,
      "",
      `When: ${when}`,
      `Device: ${device}`,
      ip !== "local" ? `Network: ${ip}` : "",
      how !== "password" ? `Method: ${how}` : "",
      "",
      "If this was you, there's nothing to do.",
      `If it wasn't, change your password and sign out other devices: ${APP_URL}/dashboard/settings/security`,
      "",
      `Turn these emails off in Settings.`,
      "",
      "— FloorTest",
    ]
      .filter((l, i, a) => l || a[i - 1])
      .join("\n"),
  });
}

/** Password was right and the account uses two-factor: check a 6-digit code or a recovery code. */
export async function checkSecondFactor(userId: number, input: string): Promise<"code" | "recovery" | null> {
  const row = await q.get<{ totp_secret: string | null; totp_last_step: number | null; recovery_codes: string }>(
    "SELECT totp_secret, totp_last_step, recovery_codes FROM users WHERE id = ? AND totp_enabled_at IS NOT NULL",
    userId,
  );
  if (!row?.totp_secret) return null;
  const step = verifyTotp(openSecret(row.totp_secret, env.secret), input, row.totp_last_step);
  if (step != null) {
    // Conditional update, so two requests racing with the same code can't both pass.
    const r = await q.run("UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)", step, userId, step);
    return r.changes ? "code" : null;
  }
  const codes: string[] = JSON.parse(row.recovery_codes || "[]");
  const h = matchRecovery(codes, input, env.secret);
  if (!h) return null;
  const r = await q.run("UPDATE users SET recovery_codes = ? WHERE id = ? AND recovery_codes = ?", JSON.stringify(codes.filter((c) => c !== h)), userId, row.recovery_codes);
  return r.changes ? "recovery" : null;
}

/* Receiver email verification */

export async function sendEmailVerification(userId: number) {
  const token = crypto.randomBytes(24).toString("base64url");
  const u = await q.get<{ email: string; name: string }>(
    "UPDATE users SET email_verify_token = ?, email_verify_sent_at = ? WHERE id = ? AND email_verified_at IS NULL RETURNING email, name",
    hashToken(token),
    now(),
    userId,
  );
  if (!u || !(await accountEmailAllowed())) return false;
  await sendMail({
    reserved: true,
    userId,
    audience: "receiver",
    to: u.email,
    secrets: [token],
    subject: "Confirm your email for FloorTest",
    body: `Hi ${greetName({ name: u.name, email_verified_at: null })},\n\nConfirm this is your email so password resets and alerts reach you:\n${APP_URL}/verify-email/${token}\n\nThe link works for 48 hours. After that, send a fresh one from your desk.\n\n— FloorTest`,
  });
  return true;
}


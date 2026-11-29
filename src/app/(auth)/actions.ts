"use server";

import { acceptInvite, acceptInviteForEmail } from "@/lib/account-members";
import { passwordStrength } from "@/lib/password-strength";

import { BOT_MESSAGE, turnstileVerdict } from "@/lib/turnstile";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NEXT_COOKIE, safeNext, TEAM_INVITE_COOKIE } from "@/lib/next-path";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { createPasswordReset, createSession, currentPerson, destroySession, hashPassword, setDesk, verifyPassword, upgradePasswordHash } from "@/lib/auth";
import { now, q } from "@/lib/db";
import { env } from "@/lib/env";
import { afterResponse, APP_URL, sendMail } from "@/lib/mail";
import { allow, recentCount, record, requestIp } from "@/lib/ratelimit";
import { afterRightPassword, claimTry, holdAnswer, loginLocked, passwordHold, recordLoginFailure } from "@/lib/login-limits";
import { alertGuessedAccount } from "@/lib/login-alert";
import { normalEmail } from "@/lib/email-normal";
import { sendWelcome } from "@/lib/onboarding";
import { checkSecondFactor, finishSignIn, sendEmailVerification } from "@/lib/security";
import { issueTicket, TICKET_MS, ticketUser, spendTicket } from "@/lib/two-step-ticket";
import { GOOGLE_LINK_COOKIE, GOOGLE_SIGNUP_COOKIE, readIdentity, readPendingLink } from "@/lib/google-auth";
import { pinGoogle } from "@/lib/google-link";
import { accountEmailAllowed } from "@/lib/email-budget";
import { HUMAN_CHECK_AFTER, HUMAN_MESSAGE, humanCheck, recentFailures } from "@/lib/human-check";
import { breachedError } from "@/lib/breached";
import { resetWithLink } from "@/lib/password-reset";
import { checkPasskey, hasPasskey, secondStepOptions, signInOptions } from "@/lib/passkeys";
import { guardTwoStep } from "@/lib/two-step-limits";
import { restorable } from "@/lib/account-deletion";
import { emailRequestBlocked } from "@/lib/email-request-limits";
import { createAccount } from "@/lib/create-account";
import { CODE_MS, DEVICE } from "@/lib/sign-in-code";
import { checkLoginCode, CODE_TOO_LONG, confirmOnFirstCode, emailLoginCode, makePass } from "@/lib/login-code";

const CHALLENGE = "floortest_2fa";
/** Set by a share link: where to land after signing in or up (see `safeNext`). */
const NEXT = NEXT_COOKIE;

async function landing(fallback: string) {
  const jar = await cookies();
  const next = jar.get(NEXT)?.value ?? "";
  if (!safeNext(next)) return fallback;
  jar.delete(NEXT);
  return next;
}

/** Password (or reset link) checked out. Accounts with two-factor get a code step first. */
async function afterPassword(userId: number, how: "password" | "reset" | "email code" | "Google") {
  const twoFactor = await q.get("SELECT 1 FROM users WHERE id = ? AND totp_enabled_at IS NOT NULL", userId);
  if (twoFactor) {
    (await cookies()).set(CHALLENGE, await issueTicket(userId), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: TICKET_MS / 1000 });
    redirect("/login/verify");
  }
  await finishSignIn(userId, how);
  redirect(await landing("/dashboard/floor"));
}

/**
 * `challenge`: show the human check (after repeated wrong tries). `holdLeft`: password tries from this device are paused
 * for this long (ms), so the form counts down; `holdFinal`: the last, 24-hour step, which offers "Report this".
 */
export type FormState = { error?: string; ok?: boolean; challenge?: boolean; holdLeft?: number; holdFinal?: boolean } | undefined;

const HOUR = 3_600_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Keeps "no such account" and "wrong password" equally slow, so timing doesn't reveal which emails exist.
const DUMMY_HASH = hashPassword("timing-equaliser"); // a promise, made once; awaited where a missing account is checked

const fromForm = (form: FormData, k: string, max: number) => String(form.get(k) || "").trim().slice(0, max);

export async function signup(_: FormState, form: FormData): Promise<FormState> {
  const firstName = fromForm(form, "first_name", 60);
  const lastName = fromForm(form, "last_name", 60);
  const email = normalEmail(fromForm(form, "email", 200));
  const handle = String(form.get("handle") || "").trim().toLowerCase();
  // Public name: their professional name, or the username when they leave it empty.
  const name = fromForm(form, "name", 80) || handle;
  const password = String(form.get("password") || "");
  if (form.get("agree") !== "on") return { error: "Please confirm you're 18 or over and agree to the Terms to create an account." };
  // The bot check fails closed for sign-up (Safety audit, 13 Nov): a sign-up it couldn't really check goes on only under
  // the tight caps (taken in createAccount, just before the insert), and the admins hear about it.
  const bot = await turnstileVerdict(form.get("cf-turnstile-response"), await requestIp(), "auth");
  if (bot === "fail") return { error: BOT_MESSAGE };
  if (!password) return { error: "Choose a password." };
  const strength = passwordStrength(password, [name, firstName, lastName, email, handle]);
  if (!strength.ok) return { error: strength.tip ?? "Choose a stronger password." };
  const leaked = await breachedError(password);
  if (leaked) return { error: leaked };
  const r = await createAccount(form, { email, firstName, lastName, handle, name, passwordHash: await hashPassword(password), verified: false }, { unchecked: bot === "open" });
  if ("error" in r) return r;
  await createSession(r.id);
  // Joining a team: accept the invite and open the team's desk straight away.
  const joined = r.teamAccount ? await enterTeam(r.teamAccount, email) : await joinTeamAfterSignup(form, r.id);
  if (joined) redirect("/dashboard/floor");
  await sendEmailVerification(r.id);
  // The guided sign-up carries on after the account exists: check your email, add a photo, your link is ready
  // (/signup/ready, which ends on /dashboard/floor?welcome=1). A share link's landing still wins.
  redirect(await landing("/signup/ready"));
}

/**
 * Sign-up after "Continue with Google" found no account. The email comes from Google (already confirmed), never from
 * the form. Same rules as any sign-up otherwise: an invite code during the beta, the required details and the Terms.
 */
export async function signupWithGoogle(_: FormState, form: FormData): Promise<FormState> {
  const jar = await cookies();
  const who = readIdentity(jar.get(GOOGLE_SIGNUP_COOKIE)?.value, env.secret);
  if (!who) return { error: "That took too long. Start again with Continue with Google." };
  const handle = String(form.get("handle") || "").trim().toLowerCase();
  // No password: they sign in with Google or an email code, and can set one later with "Forgot your password?".
  const r = await createAccount(form, {
    email: who.email,
    firstName: fromForm(form, "first_name", 60),
    lastName: fromForm(form, "last_name", 60),
    handle,
    name: fromForm(form, "name", 80) || handle,
    passwordHash: await hashPassword(crypto.randomBytes(32).toString("base64url")),
    verified: true,
  }, { googleEmail: true });
  if ("error" in r) return r;
  jar.delete(GOOGLE_SIGNUP_COOKIE);
  await q.run("UPDATE users SET google_sub = ?, google_linked_at = ? WHERE id = ?", who.sub, now(), r.id);
  await finishSignIn(r.id, "Google");
  // Joining a team (from the invite link, or an invite sent to this Google email): accept it and open the team's desk.
  if ((r.teamAccount ? await enterTeam(r.teamAccount, who.email) : null) ?? (await joinTeamAfterSignup(form, r.id)) ?? (await joinTeamByEmail(r.id)))
    redirect("/dashboard/floor");
  await sendWelcome(r.id);
  redirect(await landing("/dashboard/floor?welcome=1"));
}

/**
 * First "Continue with Google" on an existing account: the owner's password approves pinning that Google account.
 * Two-factor (if on) still follows.
 */
export async function approveGoogleLink(_: FormState, form: FormData): Promise<FormState> {
  const jar = await cookies();
  const pending = readPendingLink(jar.get(GOOGLE_LINK_COOKIE)?.value, env.secret);
  if (!pending) return { error: "That took too long. Start again with Continue with Google." };
  if (!(await allow("google_link", String(pending.userId), 10, HOUR))) return { error: "Too many tries. Wait an hour and try again." };
  const row = await q.get<{ password_hash: string; suspended_at: number | null }>("SELECT password_hash, suspended_at FROM users WHERE id = ?", pending.userId);
  if (!row || !(await verifyPassword(String(form.get("password") || ""), row.password_hash))) return { error: "That password isn't right." };
  if (row.suspended_at) return { error: "This account is suspended. To appeal, go to the Contact page and choose Suspension appeal." };
  jar.delete(GOOGLE_LINK_COOKIE);
  if (!(await pinGoogle(pending.userId, pending.sub))) return { error: "That Google account can't be connected to this account. Log in with your password instead." };
  await afterPassword(pending.userId, "Google");
  return undefined;
}

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const email = normalEmail(String(form.get("email") || "")).slice(0, 200);
  const password = String(form.get("password") || "").slice(0, 200);
  const ip = await requestIp();
  // A hold on this email from this connection (5 wrong passwords, then longer each time; lib/login-limits): checked
  // before the password, so nothing is tried while it lasts. The same answer whether or not the email has an account.
  const hold = await passwordHold("login", email, ip);
  if (hold) return holdAnswer(hold);
  // Failed attempts only: per connection, or per email when the human check is off (lib/login-limits).
  const locked = await loginLocked(email, ip);
  if (locked === "connection") return { error: "Too many attempts from this connection. Wait 15 minutes, or reset your password." };
  if (locked === "email") return { error: "Too many attempts. Wait 15 minutes, or reset your password." };
  // After a few wrong tries, prove you're human first (Cloudflare). Checked here on the server, so it can't be skipped.
  const failures = await recentFailures("login_fail_email", "login_fail_ip", email, ip);
  const human = await humanCheck(failures, form, ip);
  if (!human.ok) return { error: HUMAN_MESSAGE, challenge: true };
  // This try is counted before the password is checked, so tries at the same moment can't all get through; handed back below if it's right.
  const attempt = await claimTry("login", email, ip);
  if (attempt.hold) return holdAnswer(attempt.hold);
  const row = await q.get<{ id: number; password_hash: string; suspended_at: number | null }>("SELECT id, password_hash, suspended_at FROM users WHERE email = ?", email);
  const ok = await verifyPassword(password, row?.password_hash ?? (await DUMMY_HASH));
  if (!row || !ok) {
    const started = await recordLoginFailure(email, ip);
    if (started) {
      // The account holder hears about it (at most hourly, sent after this answer so timing gives nothing away).
      alertGuessedAccount(email, started);
      return holdAnswer(started);
    }
    return { error: "Email or password is incorrect.", challenge: failures + 1 >= HUMAN_CHECK_AFTER };
  }
  await afterRightPassword("login", email, ip, attempt);
  if (row.suspended_at && !(await restorable(row.id))) return { error: "This account is suspended. To appeal, go to the Contact page and choose Suspension appeal." };
  await upgradePasswordHash(row.id, password, row.password_hash);
  await afterPassword(row.id, "password");
  return undefined;
}

export async function logout() {
  const u = await currentPerson();
  if (u) await audit(u.id, "signed_out");
  await destroySession();
  redirect("/signed-out");
}

/** Always answers the same way, so it can't be used to discover which emails have accounts. */
export async function requestPasswordReset(_: FormState, form: FormData): Promise<FormState> {
  const email = normalEmail(String(form.get("email") || "")).slice(0, 200);
  if (!EMAIL.test(email)) return { error: "Enter the email you signed up with." };
  const ip = await requestIp();
  const blocked = await emailRequestBlocked("reset", email, ip, form);
  if (blocked) return blocked;
  // Looked up and sent after the answer has gone back, so how long the page takes never shows whether the address has
  // an account (sign-in audit M2). A suspended account gets no link: it couldn't use the session anyway.
  afterResponse(async () => {
    const user = await q.get<{ id: number; name: string }>("SELECT id, name FROM users WHERE email = ? AND suspended_at IS NULL", email);
    if (!user || !(await accountEmailAllowed())) return;
    const token = await createPasswordReset(user.id);
    await sendMail({
      reserved: true,
      userId: user.id,
      audience: "receiver",
      to: email,
      secrets: [token],
      subject: "Reset your FloorTest password",
      body: `Hi ${user.name.split(/\s+/)[0]},\n\nUse this link within an hour to choose a new password:\n${APP_URL}/reset/${token}\n\nIf you didn't ask for this, ignore this email. Your password hasn't changed.\n\n— FloorTest`,
    });
  }, "[reset] reset email failed");
  return { ok: true };
}

export async function resetPassword(token: string, _: FormState, form: FormData): Promise<FormState> {
  const password = String(form.get("password") || "");
  const strength = passwordStrength(password);
  if (!strength.ok) return { error: strength.tip ?? "Choose a stronger password." };
  if (password !== String(form.get("confirm") || "")) return { error: "The two passwords don't match." };
  const r = await resetWithLink(token, password, await requestIp());
  if ("error" in r) return r;
  const { userId } = r;
  await audit(userId, "password_reset");
  await afterPassword(userId, "reset");
  return undefined;
}

const CODE_EMAIL = "floortest_code_email";
/** The browser that asked for a code: each gets its own, so asking with someone's email never replaces theirs (M4). */
const CODE_DEVICE = "floortest_code_device";
/** The pass proving this browser asked for a code for this email (lib/login-code). */
const CODE_PASS = "floortest_code_pass";

/** Emails a 6-digit sign-in code. Always moves on to the code page, so it can't reveal which emails have accounts. */
export async function requestLoginCode(_: FormState, form: FormData): Promise<FormState> {
  const email = normalEmail(String(form.get("email") || "")).slice(0, 200);
  if (!EMAIL.test(email)) return { error: "Enter the email you signed up with." };
  const ip = await requestIp();
  const blocked = await emailRequestBlocked("login_code", email, ip, form);
  if (blocked) return blocked;
  const jar = await cookies();
  const kept = jar.get(CODE_DEVICE)?.value ?? "";
  const device = DEVICE.test(kept) ? kept : crypto.randomBytes(24).toString("base64url");
  afterResponse(() => emailLoginCode(email, device, "browser"), "[login] sign-in code email failed");
  const cookie = { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: CODE_MS / 1000 } as const;
  jar.set(CODE_EMAIL, email, cookie);
  jar.set(CODE_DEVICE, device, cookie);
  jar.set(CODE_PASS, makePass(email, device), cookie);
  redirect("/login/code/enter");
}

/** Checks the emailed code. Five wrong tries uses it up. Two-factor accounts still get the authenticator step. */
export async function verifyLoginCode(_: FormState, form: FormData): Promise<FormState> {
  const jar = await cookies();
  const email = jar.get(CODE_EMAIL)?.value ?? "";
  const device = jar.get(CODE_DEVICE)?.value ?? "";
  if (email.length > 200 || !EMAIL.test(email) || !DEVICE.test(device)) return { error: CODE_TOO_LONG };
  const checked = await checkLoginCode(email, device, jar.get(CODE_PASS)?.value ?? "", String(form.get("code") || ""), await requestIp());
  if ("error" in checked) return { error: checked.error };
  const { user } = checked;
  if (user.suspended_at && !(await restorable(user.id))) return { error: "This account is suspended. To appeal, go to the Contact page and choose Suspension appeal." };
  jar.delete(CODE_EMAIL);
  jar.delete(CODE_DEVICE);
  jar.delete(CODE_PASS);
  if (!user.email_verified_at) await confirmOnFirstCode(user.id);
  await afterPassword(user.id, "email code");
  return undefined;
}

/** Second sign-in step: a 6-digit authenticator code or a one-time recovery code. */
export async function verifySecondStep(_: FormState, form: FormData): Promise<FormState> {
  const jar = await cookies();
  const ticket = jar.get(CHALLENGE)?.value;
  const userId = await ticketUser(ticket);
  if (!userId) return { error: "That took too long. Log in again." };
  const tried = await guardTwoStep(userId, () => checkSecondFactor(userId, String(form.get("code") || "").slice(0, 40)));
  if ("held" in tried) return tried.held;
  if ("wrong" in tried) return { error: "That code didn't work. Check your authenticator app and try again." };
  const result = tried.result;
  jar.delete(CHALLENGE);
  if (!(await spendTicket(ticket, userId))) return { error: "That took too long. Log in again." };
  await finishSignIn(userId, result === "code" ? "two-factor" : "recovery code");
  redirect(await landing("/dashboard/floor"));
}

/** "Sign in with a passkey", step 1: a one-time challenge for the browser. Null when passkeys can't work at this address. */
export async function passkeySignInStart() {
  if (!(await allow("passkey_start_ip", await requestIp(), 30, 15 * 60_000))) return null;
  return signInOptions();
}

/**
 * Step 2: the passkey's answer. The device asked for a face, fingerprint or PIN before answering, so a passkey is the
 * whole sign-in, two factors in one: no password and no code step.
 */
export async function passkeySignIn(answer: unknown): Promise<FormState> {
  const ip = await requestIp();
  if ((await recentCount("passkey_fail_ip", ip, 15 * 60_000)) >= 20) return { error: "Too many attempts. Wait 15 minutes, or log in with your password." };
  const userId = await checkPasskey("signin", answer);
  if (!userId) {
    await record("passkey_fail_ip", ip);
    return { error: "That passkey didn't work. Try again, or log in with your password." };
  }
  const row = await q.get<{ suspended_at: number | null }>("SELECT suspended_at FROM users WHERE id = ?", userId);
  if (!row || (row.suspended_at && !(await restorable(userId)))) return { error: "This account is suspended. To appeal, go to the Contact page and choose Suspension appeal." };
  await finishSignIn(userId, "passkey");
  redirect(await landing("/dashboard/floor"));
}

/** Two-step with a passkey instead of the code, step 1. Null when this account has no passkey. */
export async function passkeySecondStepStart() {
  const userId = await ticketUser((await cookies()).get(CHALLENGE)?.value);
  return userId ? secondStepOptions(userId) : null;
}

/** Step 2: the passkey must belong to the account whose password (or email code) was just checked. */
export async function passkeySecondStep(answer: unknown): Promise<FormState> {
  const jar = await cookies();
  const ticket = jar.get(CHALLENGE)?.value;
  const userId = await ticketUser(ticket);
  if (!userId) return { error: "That took too long. Log in again." };
  const tried = await guardTwoStep(userId, () => checkPasskey("second", answer, userId));
  if ("held" in tried) return tried.held;
  if ("wrong" in tried) return { error: "That passkey didn't work. Try again, or enter the code from your authenticator app." };
  jar.delete(CHALLENGE);
  if (!(await spendTicket(ticket, userId))) return { error: "That took too long. Log in again." };
  await finishSignIn(userId, "passkey as two-step");
  redirect(await landing("/dashboard/floor"));
}

/** For the two-step page: whether to offer "Use a passkey instead". */
export async function secondStepHasPasskey() {
  const userId = await ticketUser((await cookies()).get(CHALLENGE)?.value);
  return userId ? hasPasskey(userId) : false;
}

/** From the dashboard banner: send the confirmation email again. */
export async function resendEmailVerification(): Promise<boolean> {
  const u = await currentPerson();
  if (!u || u.email_verified_at) return false;
  if (!(await allow("verify_email", String(u.id), 3, HOUR))) return false;
  return sendEmailVerification(u.id);
}

/** After a sign-up from a team invite: join the team and switch to its desk. */
async function joinTeamAfterSignup(form: FormData, userId: number) {
  const secret = String(form.get("team") || "");
  if (!secret) return null;
  const person = await q.get<{ id: number; email: string; email_verified_at: number | null }>("SELECT id, email, email_verified_at FROM users WHERE id = ?", userId);
  if (!person) return null;
  const inv = await acceptInvite(secret, person).catch(() => null);
  return inv ? enterTeam(inv.account_id, person.email) : null;
}

/** After a Google sign-up (email proven by Google): join the team whose invite went to that email, if any. */
async function joinTeamByEmail(userId: number) {
  const person = await q.get<{ id: number; email: string; email_verified_at: number | null }>("SELECT id, email, email_verified_at FROM users WHERE id = ?", userId);
  const inv = person ? await acceptInviteForEmail(person).catch(() => undefined) : undefined;
  return inv ? enterTeam(inv.account_id, person!.email) : null;
}

/** Just joined a team at sign-up: log it, open the team's desk, and forget the invite. */
async function enterTeam(accountId: number, email: string) {
  await audit(accountId, "team_joined", email);
  await setDesk(accountId);
  (await cookies()).delete(TEAM_INVITE_COOKIE);
  return accountId;
}

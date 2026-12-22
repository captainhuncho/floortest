import "server-only";

import { inviteBySecret, inviteForEmail } from "@/lib/account-members";
import { isAccountType } from "@/lib/account-types";
import { handleHeld } from "@/lib/accounts";
import { cleanText } from "@/lib/clean-text";
import { now, q } from "@/lib/db";
import { accountEmailAllowed } from "@/lib/email-budget";
import { newEmail, normalEmail } from "@/lib/email-normal";
import { isProtectedHandle } from "@/lib/identity";
import { recordIncident } from "@/lib/incidents";
import { claimPersonalInvite, resolveInvite } from "@/lib/invites";
import { afterResponse, APP_URL, greetName, sendMail } from "@/lib/mail";
import { maskEmail } from "@/lib/mask-email";
import { RESERVED_HANDLES } from "@/lib/plans";
import { allow, claim, handBack, recentCount, record, requestIp } from "@/lib/ratelimit";
import { isThrowawayEmail, SIGNUP_CAPS } from "@/lib/signup-guard";
import { switchOn } from "@/lib/switches";
import { termsPdfMail } from "@/lib/terms-mail";
import { declinedHash } from "@/lib/waitlist-no-thanks";
import { currentTerms, recordAcceptance } from "@/lib/terms-record";

// Account creation shared by every sign-up (website password, Google, and the app), moved here from
// src/app/(auth)/actions.ts unchanged so there is one path. Not a "use server" file, so nothing here is callable from a browser.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The same cap addToWaitlist (src/lib/waitlist.ts) puts on a waitlist row's source. */
const WAITLIST_SOURCE_MAX = 200;
const SIGNUP_BUSY = "Sign-up is busy right now. Try again later.";
const INVITE_TRIES_EMAIL = 5;
const INVITE_TRIES_IP = 20;
/** What a locked-out invite try sees, on the website and in the app. */
export const INVITE_LOCKED = "Too many tries. Wait an hour, then use the sign-up link in your invite email.";

/** Whether wrong invite tries for this email or connection in the last hour have reached the lockout. */
export async function inviteLocked(email: string, ip: string) {
  return (await recentCount("invite_fail_email", email, HOUR)) >= INVITE_TRIES_EMAIL || (await recentCount("invite_fail_ip", ip, HOUR)) >= INVITE_TRIES_IP;
}

/** Counts one wrong invite try against this email and connection. */
export async function countInviteFail(email: string, ip: string) {
  await record("invite_fail_email", email);
  await record("invite_fail_ip", ip);
}

const validTz = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
};

/** The same answer whether the email or the link name is the problem, so sign-up never confirms who has an account. */
export const INVITE_ONLY = "FloorTest is invite-only during the beta. Use the sign-up link in your invite email, with the email it went to.";

export const TAKEN = "We couldn't create an account with those details. If you already have one, log in or reset your password. Otherwise, try a different link name.";

export type NewAccount = { email: string; firstName: string; lastName: string; handle: string; name: string; passwordHash: string; verified: boolean };

/**
 * Everything both sign-ups (password and Google) check and do once the person is known: the invite (unless sign-up
 * is open), terms, the link name, the rate limit, and creating the account with its Inbox. Returns the new id or an error.
 */
export async function createAccount(form: FormData, details: NewAccount, opts: { googleEmail?: boolean; unchecked?: boolean; /** An extra budget the owner's heads-up must fit (app sign-ups share the app's email budget). */ noticeBudget?: () => Promise<boolean> } = {}): Promise<{ id: number; teamAccount?: number } | { error: string }> {
  // Cleaned here, so the website, Google and the app save the same plain names.
  const a = { ...details, firstName: cleanText(details.firstName, 60), lastName: cleanText(details.lastName, 60), name: cleanText(details.name, 80) || details.handle };
  if (form.get("agree") !== "on") return { error: "Please confirm you're 18 or over and agree to the Terms to create an account." };
  // Before the address is looked up, counted or saved anywhere.
  if (a.email && !newEmail(a.email)) return { error: "Enter a valid email." };
  const open = await switchOn("open_signup");
  // The invite code is what proves the email while sign-up is closed, so wrong guesses are counted (per email and per
  // connection) and stop well before a code could be found by trying.
  const ip = await requestIp();
  // A team invite link counts too: its masked address must not be guessable by trying emails (owner, 2 Nov).
  if ((!open || form.get("team")) && (await inviteLocked(a.email, ip))) return { error: INVITE_LOCKED };
  // Closed: only a personal Ops invite to this exact email, with its emailed code, opens an account (src/lib/invites.ts).
  const invite = await resolveInvite(String(form.get("ref") || form.get("invite") || ""), a.email, open, { emailProven: opts.googleEmail });
  // The code only ever went to that inbox, so using it proves the email.
  if (!open && invite.valid) a.verified = true;
  // A team invite sent to this email also opens sign-up during the beta (and proves the email: it came from the link).
  // With Google the email is already proven, so a live invite sent to it counts even without the invite link here.
  const team = (await teamInviteFor(form, a.email)) ?? (opts.googleEmail ? await inviteForEmail(a.email) : undefined);
  if (team) a.verified = true;
  // A live team invite typed with a different email: say which address it went to (masked), rather than creating an
  // account that silently doesn't join the team.
  const teamMiss = !team ? await liveTeamInvite(form) : undefined;
  // Counted like a wrong invite code, so the masked hint can't be used to guess the full address.
  if (teamMiss) {
    await countInviteFail(a.email, ip);
    return { error: `This invite went to ${maskEmail(teamMiss.email)}. Sign up with that email to join ${teamMiss.account_name}.` };
  }
  if (!open && !invite.valid && !team) {
    await countInviteFail(a.email, ip);
    return { error: INVITE_ONLY };
  }
  if (!a.firstName || !a.lastName || !a.email || !a.handle) return { error: "Fill in your first name, surname, username and email." };
  if (isThrowawayEmail(a.email)) return { error: "Use a permanent email address." };
  if (!/^[a-z0-9][a-z0-9-_]{1,29}$/.test(a.handle)) return { error: "Link names use 2–30 letters, numbers, - or _." };
  if (RESERVED_HANDLES.has(a.handle)) return { error: "That link name is reserved." };
  if (await isProtectedHandle(a.handle)) return { error: "That name is protected for a well-known artist. If it's you, contact us and we'll set it up." };
  if (!(await allow("signup_ip", ip, SIGNUP_CAPS.ipHour, HOUR))) return { error: "Too many sign-ups from this connection. Try again later." };
  if (!(await allow("signup_ip_day", ip, SIGNUP_CAPS.ipDay, DAY))) return { error: "Too many sign-ups from this connection. Try again tomorrow." };
  if (!(await allow("signup_all", "all", SIGNUP_CAPS.allHour, HOUR))) return { error: SIGNUP_BUSY };
  // The link name first (board #122 review): checked after the email, a taken name would answer differently for an
  // email with an account and one without, and tell them apart.
  if ((await q.get("SELECT 1 FROM users WHERE handle = ?", a.handle)) || (await handleHeld(a.handle))) return { error: "That link is taken." };
  // Never say whether an email has an account: the real owner gets a quiet heads-up instead (at most once a day), sent
  // after the answer has gone back so how long it takes never shows the email has an account (sign-in audit M2).
  const owner = await q.get<{ id: number; name: string; email_verified_at: number | null }>("SELECT id, name, email_verified_at FROM users WHERE email = ?", a.email);
  if (owner) {
    afterResponse(async () => {
      const once = await claim("signup_exists_notice", a.email, 1, 24 * HOUR);
      if (once === null) return;
      // Over another budget, the once-a-day slot goes back, so a later try can still send the heads-up.
      if (opts.noticeBudget && !(await opts.noticeBudget())) return void (await handBack(once));
      if (!(await accountEmailAllowed())) return;
      await sendMail({
        userId: owner.id,
        audience: "receiver",
        to: a.email,
        reserved: true,
        subject: "Someone tried to sign up with your email",
        body: `Hi ${greetName({ name: owner.name, email_verified_at: owner.email_verified_at })},\n\nSomeone just tried to create a FloorTest account with this email address. You already have one, so nothing was created.\n\nIf it was you, log in here: ${APP_URL}/login (forgot your password? ${APP_URL}/forgot)\n\nIf it wasn't you, you don't need to do anything.\n\n— FloorTest`,
      });
    }, "[signup] existing-account notice failed");
    return { error: TAKEN };
  }
  // Read before the transaction: a second query inside it would wait on the transaction's own connection.
  // The exact Terms text they tick, archived by its hash (Research brief, owner 15 Nov). One read for both the version
  // and the text, so a switch flip in between can't store one with the other (Safety, 12 Dec).
  const accepted = await currentTerms();
  const terms = accepted.version;
  // Taken last, just before the account is made, so junk attempts that fail any check above never use up the day's
  // unchecked slots; and handed back below unless the account is made (Safety review of #535).
  const slots = opts.unchecked ? await claimUncheckedSlots(ip) : [];
  if (!slots) return { error: SIGNUP_BUSY };
  let made = false;
  try {
    const created = await q.tx(async (db) => {
      const u = (await db.get<{ id: number }>(
        "INSERT INTO users (email, password_hash, name, first_name, last_name, handle, referred_by, invite_code, tz, signup_source, kind, terms_accepted_at, terms_version, notify_product, product_consent_at, notify_marketing, marketing_consent_at, email_verified_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id",
        a.email,
        a.passwordHash,
        a.name,
        a.firstName,
        a.lastName,
        a.handle,
        invite.referrerId,
        invite.valid ? invite.code : null,
        validTz(String(form.get("tz") || "UTC")),
        cleanText(form.get("source"), 200),
        isAccountType(form.get("kind")) ? form.get("kind") : null,
        now(),
        terms,
        form.get("updates") === "on" ? 1 : 0,
        form.get("updates") === "on" ? now() : null,
        form.get("offers") === "on" ? 1 : 0,
        form.get("offers") === "on" ? now() : null,
        a.verified ? now() : null,
        now(),
      ))!;
      // A personal invite is used once (owner, 5 Nov): marked here, in the same transaction, so two sign-ups racing on
      // one code can't both get in, and deleting this account later never brings the invite back.
      if (!(await claimPersonalInvite(db, invite.valid && invite.personal ? invite.code : null, a.email))) throw INVITE_GONE;
      // A team invite is accepted in the same transaction (owner, 5 Nov: used once). When it is what let them in during
      // the beta and a cancel, expiry or another accept landed first, the account rolls back; otherwise they just
      // don't join.
      let teamAccount: number | undefined;
      if (team) {
        const t = now();
        const took = await db.get<{ account_id: number }>(
          "UPDATE account_invites SET accepted_at = ? WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? RETURNING account_id",
          t, team.id, t,
        );
        if (took) {
          await db.run(
            "INSERT INTO account_members (account_id, user_id, role, invited_by, created_at) VALUES (?,?,?,(SELECT invited_by FROM account_invites WHERE id = ?),?) ON CONFLICT (account_id, user_id) DO NOTHING",
            took.account_id, u.id, team.role, team.id, t,
          );
          teamAccount = took.account_id;
        } else if (!open && !invite.valid) throw TEAM_GONE;
      }
      // A waitlist "no thanks" marker for this email has done its job once the address has an account (owner, 27 Nov:
      // "Delete or 2 years"; board #176). Delete only, nothing read.
      await db.run("DELETE FROM waitlist_declined WHERE email_hash = ?", declinedHash(a.email));
      // The waitlist entry goes once the address has an account (owner, 27 Nov; board #169). Only when it joined, when
      // it was invited and where it came from move onto the account, for Admin Growth and Metrics; name, role, link,
      // note and handle go with the row. The source was typed by whoever listed the address, so it stays capped text.
      const listed = await db.get<{ created_at: number; invited_at: number | null; source: string }>(
        "DELETE FROM waitlist WHERE lower(email) = ? RETURNING created_at, invited_at, source",
        normalEmail(a.email),
      );
      if (listed)
        await db.run(
          "UPDATE users SET waitlist_joined_at = ?, waitlist_invited_at = ?, waitlist_source = ? WHERE id = ?",
          listed.created_at,
          listed.invited_at,
          String(listed.source ?? "").slice(0, WAITLIST_SOURCE_MAX),
          u.id,
        );
      // The acceptance record, in the same transaction as the account: no account without its record.
      const { row: acceptance } = await recordAcceptance({ userId: u.id, email: a.email }, a.name, accepted, db);
      // No collection is made for them: each receiver names and creates their own (owner, 15 Oct; two in the beta).
      return { id: u.id, teamAccount, acceptanceId: acceptance.id };
    });
    made = true;
    // The email about the Terms they accepted (their stamped copy, or a confirmation while copies are off).
    afterResponse(() => termsPdfMail({ userId: created.id, email: a.email, name: a.name, acceptanceId: created.acceptanceId }), "[signup] terms copy failed; the queue will retry");
    return created;
  } catch (e) {
    if (e === INVITE_GONE) return { error: "This invite has been used or has expired. Ask the person who invited you for a new one." };
    if (e === TEAM_GONE) return { error: "This invite isn't valid any more. Ask the person who invited you for a new one." };
    // Lost a race for the same email or link name.
    if ((e as { code?: string })?.code === "23505") return { error: TAKEN };
    throw e;
  } finally {
    // No account, whatever the reason (a spent invite, a lost race, an error): the unchecked slots go back.
    if (!made && slots.length) await handBack(...slots).catch((err) => console.error("[signup] couldn't hand back unchecked slots", err));
  }
}

/** Thrown inside the sign-up transaction when the personal invite was claimed first, so the account rolls back. */
const INVITE_GONE = Symbol("invite gone");
/** Thrown inside the sign-up transaction when the team invite that let them in was cancelled, expired or taken first. */
const TEAM_GONE = Symbol("team invite gone");

/**
 * A sign-up the bot check let through unchecked: 2 a day per connection, 50 a day in all, and an incident (at most
 * hourly). Returns the two claimed slots (the caller hands them back if no account is made), or null when a cap
 * refuses; then the connection's slot, if claimed, is handed back at once.
 */
async function claimUncheckedSlots(ip: string): Promise<number[] | null> {
  if (await allow("signup_unchecked_alert", "all", 1, HOUR))
    // A fault in the alert itself never blocks sign-up.
    await recordIncident("server_error", "Sign-up ran without a working bot check; tight sign-up caps are on", `caps: ${SIGNUP_CAPS.openIpDay} a day per connection, ${SIGNUP_CAPS.openAllDay} a day in all`).catch((err) =>
      console.error("[signup] couldn't record the unchecked sign-up incident", err),
    );
  const mine = await claim("signup_open_ip", ip, SIGNUP_CAPS.openIpDay, DAY);
  if (mine === null) return null;
  const all = await claim("signup_open_all", "all", SIGNUP_CAPS.openAllDay, DAY);
  if (all !== null) return [mine, all];
  await handBack(mine);
  return null;
}

/** The team invite in a sign-up form, if it's live and was sent to this email. */
async function teamInviteFor(form: FormData, email: string) {
  const secret = String(form.get("team") || "");
  if (!secret) return undefined;
  const inv = await inviteBySecret(secret);
  return inv && inv.email === normalEmail(email) ? inv : undefined;
}

/** The live team invite named in a sign-up form, whatever email was typed. */
async function liveTeamInvite(form: FormData) {
  const secret = String(form.get("team") || "");
  return secret ? inviteBySecret(secret) : undefined;
}

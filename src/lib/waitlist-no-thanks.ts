import "server-only";

import crypto from "node:crypto";

import { now, q } from "@/lib/db";
import { env } from "@/lib/env";
import { emailText, WAITLIST_INVITE_WHY } from "@/lib/email-copy";
import { normalEmail } from "@/lib/email-normal";

// "No thanks" on a waitlist invite (board #176, Safety): anyone can put any address on the waitlist, so the invite it
// gets says so and carries a link to take the address off. Using it removes the waitlist entry, revokes the invite if
// it hasn't been used, and keeps the address from being listed again (waitlist_declined, a hash only). It never
// touches an account, a session, a used invite or any other email: only the waitlist reads the marker.

const DAY = 24 * 3_600_000;
/** A link works for 90 days from the invite email, whatever happens to the invite meanwhile. */
export const NO_THANKS_TTL_MS = 90 * DAY;
const MAX_TOKEN = 200;

/**
 * The address as the declined list stores it: a keyed HMAC of the normalised email, so a leaked table can't be reversed
 * by guessing addresses (Safety). Rotating APP_SECRET orphans these rows (SECURITY.md).
 */
export const declinedHash = (email: string) => crypto.createHmac("sha256", env.secret).update(`waitlist-declined:v1|${normalEmail(email)}`).digest("hex");
const emailTag = (email: string) => declinedHash(email).slice(0, 16);
const mac = (payload: string) => crypto.createHmac("sha256", env.secret).update(`waitlist-no:${payload}`).digest("base64url").slice(0, 32);

/** The token in a waitlist invite's "no thanks" link: invite id, a tag of the email (never the email) and when it was made. */
export function noThanksToken(inviteId: string, email: string, issuedAt = now()) {
  const payload = `${inviteId}.${emailTag(email)}.${issuedAt}`;
  return `${Buffer.from(payload).toString("base64url")}.${mac(payload)}`;
}

export const noThanksUrl = (inviteId: string, email: string) => `${env.appUrl}/waitlist/no-thanks?t=${noThanksToken(inviteId, email)}`;

/** The token's fields when it's ours, unaltered and inside 90 days; otherwise null. */
export function readNoThanksToken(token: unknown, at = now()): { inviteId: string; tag: string } | null {
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN) return null;
  const [p, got, extra] = token.split(".");
  if (!p || !got || extra !== undefined) return null;
  const payload = Buffer.from(p, "base64url").toString("utf8");
  const want = Buffer.from(mac(payload));
  const have = Buffer.from(got);
  if (want.length !== have.length || !crypto.timingSafeEqual(want, have)) return null;
  const m = /^([A-Za-z0-9_-]{1,100})\.([0-9a-f]{16})\.(\d{1,15})$/.exec(payload);
  if (!m) return null;
  const issued = Number(m[3]);
  if (!(issued <= at && at - issued < NO_THANKS_TTL_MS)) return null;
  return { inviteId: m[1], tag: m[2] };
}

/** Whether this address chose "no thanks"; the waitlist then takes nothing for it. */
export async function waitlistDeclined(email: string) {
  return !!(await q.get("SELECT 1 FROM waitlist_declined WHERE email_hash = ?", declinedHash(email)));
}

/**
 * Takes the address off: the token is the only authority. Returns whether the token matched its invite (pressing again
 * matches again and changes nothing more); the person always sees the same answer.
 */
export async function declineWaitlist(token: unknown): Promise<boolean> {
  const t = readNoThanksToken(token);
  if (!t) return false;
  return q.tx(async (db) => {
    const inv = await db.get<{ email: string | null }>("SELECT email FROM invites WHERE code = ?", t.inviteId);
    if (!inv?.email || emailTag(inv.email) !== t.tag) return false;
    const email = normalEmail(inv.email);
    await db.run("UPDATE invites SET revoked_at = ? WHERE code = ? AND revoked_at IS NULL AND used_at IS NULL", now(), t.inviteId);
    await db.run("DELETE FROM waitlist WHERE lower(email) = ?", email);
    await db.run("INSERT INTO waitlist_declined (email_hash, created_at) VALUES (?, ?) ON CONFLICT (email_hash) DO NOTHING", declinedHash(email), now());
    // The person's own request, so no admin; the invite id only, never the email.
    await db.run("INSERT INTO admin_log (admin_id, action, target, detail, created_at) VALUES (NULL, 'waitlist no thanks', ?, '', ?)", t.inviteId, now());
    return true;
  });
}

/**
 * A waitlist invite (board #176): anyone can list any address, so it says so and always carries the "no thanks" link.
 * An edit in Site content that drops either gets them put back here, so the person can always take their address off.
 */
export async function waitlistInviteMail(code: string, inviteId: string, email: string, handle = "") {
  const link = `${env.appUrl}/signup?invite=${encodeURIComponent(code)}${handle ? `&handle=${encodeURIComponent(handle)}` : ""}`;
  const noThanks = noThanksUrl(inviteId, email);
  const t = await emailText("waitlist_invite", { signup_url: link, code, email, no_thanks_url: noThanks });
  let body = t.body;
  if (!body.includes(WAITLIST_INVITE_WHY)) body = `${WAITLIST_INVITE_WHY}\n\n${body}`;
  if (!body.includes(noThanks)) body = `${body}\n\nNot you, or changed your mind? Take this address off the waitlist: ${noThanks}`;
  return {
    userId: null,
    audience: "support" as const,
    to: email,
    // The stored copy (Email log) hides the code and the "no thanks" link: either one acts for the person.
    secrets: [code, noThanks],
    subject: t.subject,
    body,
  };
}

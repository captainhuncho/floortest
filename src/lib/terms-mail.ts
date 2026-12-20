import "server-only";
import { q } from "./db";
import { APP_URL, greetName, sendMail } from "./mail";
import { allow } from "./ratelimit";
import { termsCopyDue } from "./terms-record";

/** These emails to one address in a day, whatever asks: a backstop under the once-per-new-tick rule (Safety M3). */
const COPIES_A_DAY = 3;

/** "20 December 2026, 10:45 UTC". */
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const acceptedOn = (ms: number) => `${day.format(ms)}, ${clock.format(ms)} UTC`;

/**
 * What people are told about the email after they accept: with the stamped copy ("Email Terms copies" on), or without
 * it (off; owner, 20 Dec). `note` is the line on Accept the Terms.
 */
export const TERMS_EMAIL_WORDS = {
  copy: {
    note: "We email you a stamped copy.",
    subject: "Your copy of the FloorTest Terms",
    body: () => "Attached is a copy of the FloorTest Terms you accepted, stamped with your name, email, the time (UTC) and the Terms version. Keep it for your records.",
  },
  noCopy: {
    note: "We'll email you a receipt.",
    subject: "You accepted the FloorTest Terms",
    body: (a: { version: string; accepted_at: number }) => `You accepted the FloorTest Terms (version ${a.version}) on ${acceptedOn(Number(a.accepted_at))}. You can read them any time at ${APP_URL}/terms.`,
  },
};

/**
 * The email an account holder gets right after sign-up or a re-tick: their stamped copy of the Terms they accepted, or,
 * while "Email Terms copies" is off, a confirmation with nothing attached. Senders without an account get the PDF on
 * their delivered email instead (once per version).
 */
export async function termsPdfMail(o: { userId: number | null; email: string; name: string; acceptanceId: number }) {
  if (!(await allow("terms_copy", o.email.toLowerCase(), COPIES_A_DAY, 86_400_000))) return;
  const a = await q.get<{ version: string; accepted_at: number }>("SELECT version, accepted_at FROM terms_acceptances WHERE id = ?", o.acceptanceId);
  if (!a) return;
  const copy = await termsCopyDue(a.accepted_at);
  const words = copy ? TERMS_EMAIL_WORDS.copy : TERMS_EMAIL_WORDS.noCopy;
  // Sent right after sign-up, so the address may not be confirmed yet.
  const u = await q.get<{ email_verified_at: number | null }>("SELECT email_verified_at FROM users WHERE id = ?", o.userId);
  return sendMail({
    userId: o.userId,
    audience: o.userId ? "receiver" : "sender",
    to: o.email,
    subject: words.subject,
    body: `Hi ${greetName({ name: o.name, email_verified_at: u?.email_verified_at ?? null })},\n\n${words.body(a)}\n\n— FloorTest`,
    reserved: true,
    ...(copy ? { termsPdf: { acceptanceId: o.acceptanceId, email: o.email } } : {}),
  });
}

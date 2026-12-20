import "server-only";
import { q } from "./db";
import { greetName, sendMail } from "./mail";
import { allow } from "./ratelimit";
import { termsCopyDue } from "./terms-record";

/** Copies emailed to one address in a day, whatever asks: a backstop under the once-per-new-tick rule (Safety M3). */
const COPIES_A_DAY = 3;

/**
 * The email that carries someone's stamped copy of the Terms they accepted. Account holders get it right after
 * sign-up or a re-tick; senders without an account get the PDF on their delivered email instead (once per version).
 * Nothing is queued while "Email Terms copies" is off.
 */
export async function termsPdfMail(o: { userId: number | null; email: string; name: string; acceptanceId: number }) {
  const a = await q.get<{ accepted_at: number }>("SELECT accepted_at FROM terms_acceptances WHERE id = ?", o.acceptanceId);
  if (!a || !(await termsCopyDue(a.accepted_at))) return;
  if (!(await allow("terms_copy", o.email.toLowerCase(), COPIES_A_DAY, 86_400_000))) return;
  // Sent right after sign-up, so the address may not be confirmed yet.
  const u = await q.get<{ email_verified_at: number | null }>("SELECT email_verified_at FROM users WHERE id = ?", o.userId);
  return sendMail({
    userId: o.userId,
    audience: o.userId ? "receiver" : "sender",
    to: o.email,
    subject: "Your copy of the FloorTest Terms",
    body: `Hi ${greetName({ name: o.name, email_verified_at: u?.email_verified_at ?? null })},\n\nAttached is a copy of the FloorTest Terms you accepted, stamped with your name, email, the time (UTC) and the Terms version. Keep it for your records.\n\n— FloorTest`,
    reserved: true,
    termsPdf: { acceptanceId: o.acceptanceId, email: o.email },
  });
}

import "server-only";
import { oneLine } from "./clean-text";
import type { User } from "./db";
import { APP_URL, noFullLinks, sendMail } from "./mail";

/**
 * The team invite email, one copy for the website and the app (board #534), so both send the same words. The secret
 * goes only into the link; `secrets` keeps it out of the mail log.
 */
export async function mailTeamInvite(
  u: Pick<User, "id" | "name" | "handle" | "actor_id" | "actor_name">,
  secret: string,
  email: string,
  role: "admin" | "member",
) {
  const own = u.actor_id === u.id;
  const team = noFullLinks(oneLine(u.name));
  const person = noFullLinks(oneLine(u.actor_name));
  await sendMail({
    userId: u.id,
    audience: "receiver",
    to: email,
    secrets: [secret],
    subject: own ? `${team} invited you to their team on FloorTest` : `${person} invited you to ${team}'s team on FloorTest`,
    body: `Hi,\n\n${own ? team : `${person} (${team})`} invited you to join their team on FloorTest as ${role === "admin" ? "an A&R / Admin" : "a member"}, to review and reply to the music sent to ${APP_URL.replace(/^https?:\/\//, "")}/${u.handle}.\n\nThere's no code to type: open this link to accept (it works for 7 days):\n${APP_URL}/join/${secret}\n\nYou'll use your own FloorTest login with this email address (${email}). No account yet? Create one from that link, with a password or with Google.\n\n— FloorTest`,
  });
}

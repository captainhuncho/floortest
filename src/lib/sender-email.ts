import "server-only";
import { atLeast, type TeamRole } from "./account-members";
import { asPerson, q } from "./db";

/**
 * Which sender emails a person on the desk reads. A track the desk adds to a collection itself is filed under a sender
 * entry of its own, with the owner's name and email. The owner and A&R / Admins read every address; a Member reads
 * senders' addresses, and the desk's own entry by name only.
 */
type Desk = { id: number; actor_id: number; role: TeamRole };

/** SQL, for a row `s` of senders: the entry is the desk's own (the owner's account, or the owner's address). */
export const OWN_ENTRY =
  "(s.account_id IS NOT DISTINCT FROM s.user_id OR EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id AND lower(u.email) = lower(s.email)))";

/** SQL, for a row `s` of senders: its email as this person reads it, empty when it isn't theirs to see. Show and search by this. */
export const senderEmailSql = (role: TeamRole) => (atLeast(role, "admin") ? "s.email" : `(CASE WHEN ${OWN_ENTRY} THEN '' ELSE s.email END)`);

/** One sender's email as this person reads it. `ownedSender` keeps the real one, for replies and reports. */
export async function senderEmailFor(desk: Desk, senderId: number) {
  const row = await asPerson(desk.actor_id, () =>
    q.get<{ email: string }>(`SELECT ${senderEmailSql(desk.role)} AS email FROM senders s WHERE s.id = ? AND s.user_id = ?`, senderId, desk.id),
  );
  return row?.email ?? "";
}

import "server-only";
import { q, type User } from "@/lib/db";
import { personalHistory } from "@/lib/sent-people";

export type SentRow = {
  id: number; token_sealed: string | null; title: string; artist: string; created_at: number; played_at: number | null; downloaded_at: number | null;
  replied_at: number | null; played_out_at: number | null; receiver: string; handle: string;
};

/**
 * What this account has sent from its address since it confirmed it, newest first. The receiver's keep/pass decision is
 * private and never included, and neither is when a file left the desk: Not for me files leave after 30 days and undecided
 * ones after 90, so the removal date would give the decision away. A track nobody played shows as not listened to once the
 * 90 days are up (plans.ts).
 * A receiver's desk keeps one sender entry per address, so an entry counts only while its address is this account's own
 * and it is linked to this account or to none, and a track on it only from the day the address was confirmed here.
 */
export function sentBy(user: Pick<User, "id" | "email" | "email_verified_at">) {
  return q.all<SentRow>(
    `SELECT t.id, t.token_sealed, t.title, t.artist, t.created_at, t.played_at, t.downloaded_at, t.replied_at, t.played_out_at, u.name AS receiver, u.handle
     FROM tracks t JOIN senders s ON s.id = t.sender_id JOIN users u ON u.id = t.user_id
     WHERE lower(s.email) = ? AND (s.account_id = ? OR s.account_id IS NULL) AND t.created_at >= ?::bigint AND t.project_track_id IS NULL
     ORDER BY t.created_at DESC, t.id DESC LIMIT 200`,
    user.email.toLowerCase(),
    user.id,
    // Null until this account has proved it owns its email: nothing is on or after null, so nothing shows.
    user.email_verified_at,
  );
}

/** The Send page's history: the signed-in person's own sends on their own desk (lib/sent-people), empty anywhere else. */
export async function ownSends(user: Pick<User, "id" | "actor_id" | "role" | "email" | "email_verified_at">, viewing: boolean) {
  return personalHistory(user, viewing) ? sentBy(user) : [];
}

import "server-only";
import type { TeamRole } from "@/lib/account-members";
import { asPerson, q, type Track } from "@/lib/db";
import { senderEmailSql } from "@/lib/sender-email";
import type { Row } from "./TrackList";
import { parseCues } from "@/lib/cues";
import { readLinks } from "@/lib/socials";
import { COVER_COLUMNS, playerCover, type CoverSource } from "@/lib/covers";

/**
 * The track columns the desk lists read (List, Review queue, a collection, Prepare for set): never the whole row, so the
 * receipt token, file keys and the rest stay in the database (owner rule "send only the fields needed", 1 Nov).
 */
const LIST_FIELDS = [
  "id", "sender_id", "title", "artist", "message", "genre", "duration", "bpm", "energy", "cues", "peaks", "decision",
  "played_at", "downloaded_at", "replied_at", "created_at", "release_status", "mix_status", "duplicate_of", "release_id", "track_no",
] as const;
export type ListTrack = Pick<Track, (typeof LIST_FIELDS)[number]>;
/** The Queue's Sender filter. A copy added from Projects never shows who is behind it, so it isn't under anyone's name. */
export const QUEUE_SENDER = "(t.sender_id = ? AND t.project_track_id IS NULL)";
export const QUEUE_SENDERS = `SELECT s.id, s.name FROM senders s JOIN tracks t ON t.sender_id = s.id AND t.deleted_at IS NULL AND t.project_track_id IS NULL
       WHERE s.user_id = ? GROUP BY s.id ORDER BY lower(s.name)`;
/** "Verified only" is about who sent it, so a copy added from Projects isn't in it. */
export const QUEUE_VERIFIED = "(s.verified_at IS NOT NULL AND t.project_track_id IS NULL)";
/**
 * What the Review Queue's search looks in (five values), with a sender's email as this person reads it. A copy added from
 * Projects never matches on the name or address behind it.
 */
export const queueSearch = (user: { role: TeamRole }) =>
  `(t.title ILIKE ? OR t.artist ILIKE ? OR ((s.name ILIKE ? OR ${senderEmailSql(user.role)} ILIKE ?) AND t.project_track_id IS NULL) OR t.genre ILIKE ?)`;

/**
 * What a list row says about who sent the track. A copy added from Projects (board #406) has no sender: no name, address,
 * links or verified state, and no Reply.
 */
export const senderShown = (t: { sender_id: number; project_track_id: number | null; sender_name: string; sender_email: string; sender_verified: number | null }) =>
  t.project_track_id == null
    ? { senderId: t.sender_id, sender: t.sender_name, senderEmail: t.sender_email, senderVerified: !!t.sender_verified, canReply: true }
    : { senderId: 0, sender: "From your projects", senderEmail: "", senderVerified: false, canReply: false };
export const senderLinksShown = (t: { project_track_id: number | null; sender_links: string | null }) => (t.project_track_id == null ? readLinks(t.sender_links) : []);

export const LIST_COLUMNS = LIST_FIELDS.map((f) => `t.${f}`).join(", ");

/**
 * Track rows for list views: every live track, optionally just one collection and/or just kept ones. The read runs as
 * `actor` (the signed-in person) under the per-person rules (B8) as well as the desk filter.
 */
/** `covers`: also give each row the cover and the callout's name the web players show. Off for the app's API, which has no use for them. */
export async function loadRows(userId: number, opts: { collectionId?: number; keptOnly?: boolean; inSet?: boolean; covers?: boolean; actor: number }): Promise<Row[]> {
  const where = ["t.user_id = ?", "t.deleted_at IS NULL"];
  const args: number[] = [userId];
  if (opts.collectionId) {
    where.push("t.collection_id = ?");
    args.push(opts.collectionId);
  }
  if (opts.keptOnly) where.push("t.decision = 'kept'");
  if (opts.inSet) where.push("t.decision = 'kept' AND t.set_cleared_at IS NULL");
  const read = () =>
    q.all<ListTrack & Omit<CoverSource, "id"> & { sender_name: string; collection_name: string | null }>(
      `SELECT ${LIST_COLUMNS}, ${COVER_COLUMNS}, CASE WHEN t.project_track_id IS NOT NULL THEN 'From your projects' ELSE s.name END AS sender_name, c.name AS collection_name FROM tracks t
       JOIN senders s ON s.id = t.sender_id LEFT JOIN collections c ON c.id = t.collection_id AND c.user_id = t.user_id
       WHERE ${where.join(" AND ")} ORDER BY ${opts.keptOnly || opts.inSet ? "t.decided_at DESC" : "t.created_at DESC"} LIMIT 500`,
      ...args,
    );
  const tracks = await asPerson(opts.actor, read);
  return tracks.map((t) => ({
    id: t.id,
    title: t.title,
    artist: t.artist,
    sender: t.sender_name,
    collection: opts.collectionId ? null : t.collection_name,
    genre: t.genre,
    duration: t.duration,
    bpm: t.bpm,
    peaks: t.peaks ? JSON.parse(t.peaks) : null,
    played: !!t.played_at,
    downloaded: !!t.downloaded_at,
    decision: t.decision,
    hasMessage: !!t.message,
    createdAt: t.created_at,
    energy: t.energy,
    cueCount: parseCues(t.cues, t.duration).length,
    ...(opts.covers ? { cover: playerCover(t), callout: t.collection_name ? { name: t.collection_name } : null } : {}),
  }));
}

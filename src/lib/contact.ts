/** One contact's history on a desk (the contact page): counts over everything, the latest tracks and messages only. */
import "server-only";
import { asPerson, q, type Track } from "./db";

/** Tracks shown at first, and how many more each "Show more" adds; the most a link can ask for. */
export const TRACK_PAGE = 50;
export const MAX_TRACKS = 1000;
/** The conversation shows this person's latest messages, replies and notes. */
export const MAX_MESSAGES = 200;
/** The furthest "Earlier messages" page an address may ask for. */
export const MAX_MESSAGE_PAGE = 1000;

/** `id` names one message for the app to jump to: "t" and the track's id for a sender's message, "e" and the event's for a reply or note. */
export type ContactMessage =
  | { id: string; kind: "message"; at: number; text: string; track: string; trackId: number }
  | { id: string; kind: "reply" | "note"; at: number; text: string; track: string | null; trackId: number | null };
export type ContactTrack = Pick<Track, "id" | "title" | "duration" | "decision" | "played_at" | "downloaded_at" | "deleted_at" | "created_at"> & {
  collection_name: string | null;
};

/** How many tracks a "?n=" asks to see, rounded up to whole pages and kept within the limits. */
export const tracksShown = (n: unknown) => Math.min(MAX_TRACKS, Math.max(TRACK_PAGE, Math.ceil((Number(n) || TRACK_PAGE) / TRACK_PAGE) * TRACK_PAGE));

/**
 * For a single submission, filter both lists before limiting them. Counts remain contact-wide.
 * The sender must already be checked as this desk's (ownedSender). The numbers count every track they sent, the list is
 * the newest `shown`, and the conversation the newest MAX_MESSAGES (oldest first), with `olderMessages` when there are more.
 * `messagePage` counts back from the newest, for one submission only; anything but a whole number from 0 is the first page.
 * Read as `actor`, the signed-in person (per-person rules, B8), so the database itself shows nothing from a desk they
 * don't work, whatever sender id reaches it; every read also names `desk`, the desk being worked.
 */
export async function contactHistory(actor: number, desk: number, senderId: number, shown: number, conversationTrack?: number, messagePage = 0) {
  const [stats, tracks, latest] = await asPerson(actor, () => Promise.all([
    q.get<{ sent: number; kept: number; downloaded: number; first_at: number | null; last_at: number | null }>(
      `SELECT COUNT(*)::int AS sent, (COUNT(*) FILTER (WHERE decision = 'kept'))::int AS kept,
         (COUNT(*) FILTER (WHERE downloaded_at IS NOT NULL))::int AS downloaded, MIN(created_at) AS first_at, MAX(created_at) AS last_at
       FROM tracks WHERE sender_id = ? AND user_id = ? AND project_track_id IS NULL`,
      senderId,
      desk,
    ),
    q.all<ContactTrack>(
      `SELECT t.id, t.title, t.duration, t.decision, t.played_at, t.downloaded_at, t.deleted_at, t.created_at, c.name AS collection_name
         FROM tracks t LEFT JOIN collections c ON c.id = t.collection_id AND c.user_id = t.user_id WHERE t.sender_id = ? AND t.user_id = ? AND t.project_track_id IS NULL ${conversationTrack ? "AND t.id = ?" : ""} ORDER BY t.created_at DESC, t.id DESC LIMIT ?`,
      senderId,
      desk,
      ...(conversationTrack ? [conversationTrack] : []),
      shown,
    ),
    q.all<{ id: string; kind: ContactMessage["kind"]; at: number; text: string; track: string | null; track_id: number | null }>(
      `SELECT id, kind, at, text, track, track_id FROM (
         SELECT 't' || t.id AS id, t.id AS n, 'message' AS kind, t.created_at AS at, t.message AS text, t.title AS track, t.id AS track_id FROM tracks t
           WHERE t.sender_id = ? AND t.user_id = ? AND t.message != '' AND t.project_track_id IS NULL
         UNION ALL
         SELECT 'e' || e.id, e.id, e.type, e.created_at, e.detail, CASE WHEN t.sender_id = e.sender_id THEN t.title END, CASE WHEN t.sender_id = e.sender_id THEN t.id END FROM events e LEFT JOIN tracks t ON t.id = e.track_id AND t.user_id = e.user_id
           WHERE e.sender_id = ? AND e.user_id = ? AND e.type IN ('reply', 'note') AND t.project_track_id IS NULL
       ) m ${conversationTrack ? "WHERE track_id = ? AND kind IN ('message', 'reply')" : ""} ORDER BY at DESC, kind DESC, n DESC LIMIT ? OFFSET ?`,
      senderId,
      desk,
      senderId,
      desk,
      ...(conversationTrack ? [conversationTrack] : []),
      MAX_MESSAGES + 1,
      conversationTrack && Number.isSafeInteger(messagePage) ? Math.max(0, messagePage) * MAX_MESSAGES : 0,
    ),
  ]));
  const thread = latest
    .slice(0, MAX_MESSAGES)
    .reverse()
    .map((m) => ({ id: m.id, kind: m.kind, at: Number(m.at), text: m.text, track: m.track, trackId: m.track_id }) as ContactMessage);
  return {
    sent: stats!.sent,
    kept: stats!.kept,
    downloaded: stats!.downloaded,
    firstSent: stats!.first_at === null ? undefined : Number(stats!.first_at),
    lastSent: stats!.last_at === null ? undefined : Number(stats!.last_at),
    tracks,
    thread,
    olderMessages: latest.length > MAX_MESSAGES,
  };
}

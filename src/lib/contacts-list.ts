import { asPerson, q, likeContains } from "@/lib/db";
import { senderEmailSql } from "@/lib/sender-email";
import type { TeamRole } from "@/lib/account-members";
import { pickShow, pickSort } from "@/app/dashboard/contacts/filters";

/**
 * The Contacts list and its Messages view, shared by the website page and the app's routes, so both read the same
 * rows the same way. Every read runs as the signed-in person (per-person rules, B8) and is scoped to the desk.
 * Filters and sorts come from the fixed lists in filters.ts by key, never from the request (owner's SQL rule).
 */
export type ContactRow = {
  id: number;
  name: string;
  email: string;
  verified_at: number | null;
  blocked_at: number | null;
  sent: number;
  kept: number;
  downloaded: number;
  last_at: number | null;
  last_message: string | null;
  last_message_kind: "message" | "reply" | null;
  total_people: number;
  total_sent: number;
  total_engaged: number;
};

export type ContactMessageRow = { id: string; sender_id: number; name: string; at: number; text: string; kind: "message" | "reply"; track_id: number | null; title: string; collection: string | null };

/** The most messages the Messages view shows. */
export const MESSAGES_SHOWN = 200;

type Desk = { id: number; actor_id: number };

/** Senders with their track stats and latest message, `limit` from `offset`; the totals count everyone who matches. */
export async function contactRows(user: Desk & { role: TeamRole }, opts: { show?: string; sort?: string; search?: string; limit: number; offset?: number }) {
  const show = pickShow(opts.show);
  const sort = pickSort(opts.sort);
  const search = (opts.search ?? "").trim().slice(0, 100);
  const email = senderEmailSql(user.role);
  return asPerson(user.actor_id, () => q.all<ContactRow>(`WITH msgs AS (
         SELECT sender_id, created_at AS at, message AS text, 'message' AS kind FROM tracks WHERE user_id = ? AND message != '' AND project_track_id IS NULL
         UNION ALL
         SELECT sender_id, created_at, detail, 'reply' FROM events WHERE user_id = ? AND type = 'reply'
       ), lm AS (
         SELECT sender_id, text, kind, ROW_NUMBER() OVER (PARTITION BY sender_id ORDER BY at DESC) AS rn FROM msgs
       )
       SELECT s.id, s.name, ${email} AS email, s.verified_at, s.blocked_at,
              COUNT(t.id) AS sent,
              COUNT(CASE WHEN t.decision = 'kept' THEN 1 END) AS kept,
              COUNT(t.downloaded_at) AS downloaded,
              MAX(t.created_at) AS last_at,
              lm.text AS last_message, lm.kind AS last_message_kind,
              COUNT(*) OVER () AS total_people,
              SUM(COUNT(t.id)) OVER () AS total_sent,
              SUM(CASE WHEN COUNT(CASE WHEN t.decision = 'kept' THEN 1 END) > 0 OR lm.kind = 'reply' THEN 1 ELSE 0 END) OVER () AS total_engaged
       FROM senders s
       -- Copies added from Projects (board #406) aren't sends from anyone.
       LEFT JOIN tracks t ON t.sender_id = s.id AND t.user_id = s.user_id AND t.deleted_at IS NULL AND t.project_track_id IS NULL
       LEFT JOIN lm ON lm.sender_id = s.id AND lm.rn = 1
       WHERE s.user_id = ? AND ${show[2]} ${search ? `AND (s.name ILIKE ? OR ${email} ILIKE ?)` : ""}
       GROUP BY s.id, lm.text, lm.kind ORDER BY ${sort[2]}, s.id LIMIT ? OFFSET ?`,
    user.id, user.id, user.id, ...(search ? [likeContains(search), likeContains(search)] : []), opts.limit, opts.offset ?? 0));
}

/** The latest track from each of these senders. */
export async function latestTrackBySender(user: Desk, ids: number[]) {
  if (!ids.length) return new Map<number, { sender_id: number; title: string; collection: string | null; created_at: number }>();
  const rows = await asPerson(user.actor_id, () =>
    q.all<{ sender_id: number; title: string; collection: string | null; created_at: number }>(
      `SELECT DISTINCT ON (t.sender_id) t.sender_id, t.title, c.name AS collection, t.created_at
         FROM tracks t LEFT JOIN collections c ON c.id = t.collection_id AND c.user_id = t.user_id
         WHERE t.user_id = ? AND t.project_track_id IS NULL AND t.deleted_at IS NULL AND t.sender_id IN (${ids.map(() => "?").join(",")}) ORDER BY t.sender_id, t.created_at DESC, t.id DESC`,
      user.id,
      ...ids,
    ),
  );
  return new Map(rows.map((l) => [l.sender_id, l]));
}

/** Messages both ways, newest first: from them, your replies, or all. */
export async function contactMessages(user: Desk, from: "all" | "them" | "you") {
  return asPerson(user.actor_id, () => q.all<ContactMessageRow>(
    `SELECT id, sender_id, name, at, text, kind, track_id, title, collection FROM (
       SELECT 't' || t.id AS id, t.sender_id, s.name, t.created_at AS at, t.message AS text, 'message' AS kind, t.id AS track_id, t.title, c.name AS collection
         FROM tracks t JOIN senders s ON s.id = t.sender_id AND s.user_id = t.user_id LEFT JOIN collections c ON c.id = t.collection_id AND c.user_id = t.user_id
         WHERE t.user_id = ? AND t.message != '' AND t.project_track_id IS NULL
       UNION ALL
       SELECT 'e' || e.id, e.sender_id, s.name, e.created_at, e.detail, 'reply', t.id, COALESCE(t.title, ''), c.name
         FROM events e JOIN senders s ON s.id = e.sender_id AND s.user_id = e.user_id LEFT JOIN tracks t ON t.id = e.track_id AND t.user_id = e.user_id AND t.sender_id = e.sender_id LEFT JOIN collections c ON c.id = t.collection_id AND c.user_id = t.user_id
         WHERE e.user_id = ? AND e.type = 'reply' AND t.project_track_id IS NULL
     ) m ${from === "them" ? "WHERE kind = 'message'" : from === "you" ? "WHERE kind = 'reply'" : ""} ORDER BY at DESC LIMIT ${MESSAGES_SHOWN}`,
    user.id,
    user.id,
  ));
}

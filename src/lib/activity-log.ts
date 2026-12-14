import "server-only";
import { q, type EventRow } from "@/lib/db";

/**
 * The Activity log's views and words, shared by the website page and the app's route, so both show the same entries.
 * "you" reads the account log through recentAudit (which keeps the holder's personal entries from teammates); every
 * other view reads the desk's events. The view only ever picks one of these by key (owner's SQL rule, 24 Oct).
 */
export const ACTIVITY_VIEWS = [
  ["you", "Your actions", null],
  ["all", "Everything", null],
  ["decisions", "Decisions", ["kept", "passed"]],
  ["signals", "Sent to senders", ["played", "downloaded", "reply"]],
  ["intake", "Arrivals", ["submitted", "deleted", "expired", "blocked", "unblocked"]],
] as const;

export type ActivityView = (typeof ACTIVITY_VIEWS)[number][0];
export const pickView = (key: string | undefined) => ACTIVITY_VIEWS.find(([k]) => k === key) ?? ACTIVITY_VIEWS[0];

/** Desk events in the log's words: the action alone, since the WHO column says who did it. */
export const EVENT_LABELS: Record<EventRow["type"], string> = {
  submitted: "Arrived",
  played: "Listened to",
  downloaded: "Downloaded",
  kept: "Kept",
  passed: "Not for me",
  note: "Private note",
  reply: "Replied",
  deleted: "Deleted",
  expired: "Auto-deleted",
  moved: "Moved",
  blocked: "Blocked a sender",
  unblocked: "Unblocked a sender",
  played_out: "Played out",
  shared: "Shared with a colleague",
};

export type DeskEvent = Pick<EventRow, "id" | "sender_id" | "track_id" | "type" | "detail" | "created_at" | "actor_id"> & {
  track_title: string | null;
  track_deleted: boolean;
  sender_name: string;
  actor_name: string | null;
};

/** The desk's events for a view (never notes outside a view that names them), newest first. */
export async function deskEvents(deskId: number, types: readonly EventRow["type"][] | null, { limit, offset = 0 }: { limit: number; offset?: number }) {
  return q.all<DeskEvent>(
    `SELECT e.id, e.sender_id, e.track_id, e.type, e.detail, e.created_at, e.actor_id, t.title AS track_title, (t.deleted_at IS NOT NULL) AS track_deleted,
            CASE WHEN t.project_track_id IS NOT NULL THEN 'From your projects' ELSE s.name END AS sender_name,
            (SELECT a.name FROM users a WHERE a.id = e.actor_id AND e.actor_id <> e.user_id) AS actor_name
       FROM events e
       LEFT JOIN tracks t ON t.id = e.track_id AND t.user_id = e.user_id JOIN senders s ON s.id = e.sender_id AND s.user_id = e.user_id
      WHERE e.user_id = ? ${types ? `AND e.type IN (${types.map(() => "?").join(",")})` : "AND e.type != 'note'"}
      ORDER BY e.created_at DESC, e.id DESC LIMIT ? OFFSET ?`,
    deskId,
    ...(types ?? []),
    limit,
    offset,
  );
}

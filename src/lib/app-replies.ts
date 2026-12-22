import "server-only";
import { canApprove, decideHeld, TeamError } from "./account-members";
import { asPerson, asSystem, now, q, type User } from "./db";
import { ownedSender, ownedTrack } from "./desk";
import { audit } from "./audit";
import { NO_REPLY_FROM_PROJECTS } from "./project-track-actions";
import { deliverLater } from "./mail";
import { writeReply } from "./review";

type Desk = Pick<User, "id" | "role" | "actor_id">;

/** Someone no longer visible to the person (left the team): their words stay, their name does not (Safety, 11 Dec). */
const FORMER = "Former teammate";
/** How long a person's own decided replies stay in their list, so they see "Turned down by …" (spec v2 §3). */
export const RECENT_MS = 7 * 86_400_000;

export type WaitingReply = {
  id: number;
  author: string;
  sender: string;
  trackId: number | null;
  title: string | null;
  body: string;
  createdAt: number;
  mine: boolean;
};

export type DecidedReply = { id: number; sender: string; trackId: number | null; title: string | null; status: "sent" | "rejected"; decidedBy: string; decidedAt: number };

/**
 * Replies waiting on this desk, as the website's heldReplies: every waiting one for an approver (the chosen approver,
 * the owner, A&R / Admins), else only the person's own. Plus the person's own replies decided in the last week, with
 * who decided. Read as the person, so a teammate who left shows as FORMER. Names only: no email or account id.
 */
export async function repliesFor(desk: Desk) {
  const approver = await canApprove(desk);
  return asPerson(desk.actor_id, async () => {
    const waiting = await q.all<{ id: number; author: string; sender: string; track_id: number | null; title: string | null; body: string; created_at: number; mine: boolean }>(
      `SELECT h.id, COALESCE(a.name, '${FORMER}') AS author, s.name AS sender, h.track_id, t.title, h.body, h.created_at,
              (h.author_id = ?) AS mine
       FROM held_replies h JOIN senders s ON s.id = h.sender_id LEFT JOIN users a ON a.id = h.author_id
       LEFT JOIN tracks t ON t.id = h.track_id AND t.deleted_at IS NULL
       WHERE h.account_id = ? AND h.status = 'waiting' ${approver ? "" : "AND h.author_id = ?"}
       ORDER BY h.created_at, h.id LIMIT 200`,
      ...(approver ? [desk.actor_id, desk.id] : [desk.actor_id, desk.id, desk.actor_id]),
    );
    const decided = await q.all<{ id: number; sender: string; track_id: number | null; title: string | null; status: "sent" | "rejected"; decided_by: string; decided_at: number }>(
      `SELECT h.id, s.name AS sender, h.track_id, t.title, h.status, COALESCE(d.name, '${FORMER}') AS decided_by, h.decided_at
       FROM held_replies h JOIN senders s ON s.id = h.sender_id LEFT JOIN users d ON d.id = h.decided_by
       LEFT JOIN tracks t ON t.id = h.track_id AND t.deleted_at IS NULL
       WHERE h.account_id = ? AND h.author_id = ? AND h.status IN ('sent', 'rejected') AND h.decided_at > ?
       ORDER BY h.decided_at DESC, h.id DESC LIMIT 50`,
      desk.id, desk.actor_id, now() - RECENT_MS,
    );
    return {
      canApprove: approver,
      waiting: waiting.map((r): WaitingReply => ({
        id: Number(r.id), author: r.author, sender: r.sender, trackId: r.track_id === null ? null : Number(r.track_id),
        title: r.title, body: r.body, createdAt: Number(r.created_at), mine: !!r.mine,
      })),
      recent: decided.map((r): DecidedReply => ({
        id: Number(r.id), sender: r.sender, trackId: r.track_id === null ? null : Number(r.track_id), title: r.title,
        status: r.status, decidedBy: r.decided_by, decidedAt: Number(r.decided_at),
      })),
    };
  });
}

/** Track ids on this desk with a reply waiting that the person may see (approvers: any; others: their own). */
export async function waitingOn(desk: Desk, trackIds: number[]): Promise<Set<number>> {
  if (!trackIds.length) return new Set();
  const approver = await canApprove(desk);
  const ids = trackIds.map(() => "?").join(",");
  const rows = await asPerson(desk.actor_id, () =>
    q.all<{ track_id: number }>(
      `SELECT DISTINCT track_id FROM held_replies WHERE account_id = ? AND status = 'waiting' AND track_id IN (${ids}) ${approver ? "" : "AND author_id = ?"}`,
      ...[desk.id, ...trackIds, ...(approver ? [] : [desk.actor_id])],
    ),
  );
  return new Set(rows.map((r) => Number(r.track_id)));
}

export type Decision = { status: "sent" | "rejected" | "refused"; message: string } | "not found" | "not allowed";

/** Why a reply can't go out. Thrown inside the decision's transaction, so the reply is left waiting. */
class ReplyRefused extends Error {}

/**
 * An approver sends a waiting reply or turns it down, on the website and in the app: never the person's own reply, never
 * to a blocked sender, never about a copy from Projects. Marking it sent, the track's replied mark, the log entry and the
 * queued email are one transaction, so a refusal or a failure leaves the reply waiting. `edited` is the website
 * approver's wording; the app sends the reply exactly as written (it never edits another person's words).
 */
export async function decideReply(u: User, heldId: number, send: boolean, edited = ""): Promise<Decision> {
  if (!(await canApprove(u))) return "not allowed";
  if (!Number.isSafeInteger(heldId)) return "not found";
  const h = await asPerson(u.actor_id, () =>
    q.get<{ sender_id: number; track_id: number | null; author_id: number | null }>(
      "SELECT sender_id, track_id, author_id FROM held_replies WHERE id = ? AND account_id = ? AND status = 'waiting'",
      heldId, u.id,
    ),
  );
  if (!h || h.author_id === u.actor_id) return "not found";
  const s = await ownedSender(u, h.sender_id);
  if (!s) return "not found";
  const t = h.track_id ? await ownedTrack(u, Number(h.track_id)) : undefined;
  let mail = 0;
  try {
    // The reply, sender and track were found as the person. The desk's approval setting, the mail queue and the track's
    // replied mark are the app's own, so the decision itself runs as the app (as sendReply).
    const d = await asSystem(() =>
      decideHeld(u, heldId, send ? "sent" : "rejected", async (db, held) => {
        if (!send) return;
        // Read here, and held until the end, so a block made at the same moment is either seen or waits its turn.
        const sender = await db.get<{ blocked_at: number | null }>("SELECT blocked_at FROM senders WHERE id = ? FOR SHARE", s.id);
        if (!sender || sender.blocked_at) throw new ReplyRefused(`Not sent: you blocked ${s.name}.`);
        mail = await writeReply(db, u, s, t, edited || held.body);
        if (!mail) throw new ReplyRefused(NO_REPLY_FROM_PROJECTS);
      }),
    );
    if (!d) return "not found";
  } catch (e) {
    if (e instanceof ReplyRefused) return { status: "refused", message: e.message };
    if (e instanceof TeamError) return "not found";
    throw e;
  }
  if (mail) deliverLater(mail);
  await audit(u.id, send ? "reply_approved" : "reply_rejected", s.name, h.track_id);
  return send ? { status: "sent", message: `Reply emailed to ${s.name}.` } : { status: "rejected", message: "Turned down." };
}

/** The author withdraws their own waiting reply (owner's pick, 10 Dec). Only theirs, only while it waits; once. */
export async function withdrawHeld(u: Desk, heldId: number) {
  const r = await asPerson(u.actor_id, () =>
    q.get<{ id: number }>(
      "UPDATE held_replies SET status = 'withdrawn', decided_by = ?, decided_at = ? WHERE id = ? AND account_id = ? AND author_id = ? AND status = 'waiting' RETURNING id",
      u.actor_id, now(), heldId, u.id, u.actor_id,
    ),
  );
  return !!r;
}

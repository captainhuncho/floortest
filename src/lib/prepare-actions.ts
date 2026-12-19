import "server-only";
/** Prepare's changes that both the website's actions (src/app/dashboard/actions/review.ts) and the app's /api/v1 routes run. */
import { cleanLines } from "./clean-text";
import { holdReply, replyNeedsApproval } from "./account-members";
import { audit } from "./audit";
import { asPerson, asSystem, now, q, type User } from "./db";
import { ownedSender, ownedTrack } from "./desk";
import { claimOnce } from "./once";
import { allow } from "./ratelimit";
import { reply } from "./review";
import { trackUse } from "./usage";

/** Starts a new Prepare for set batch. Tracks stay kept; they just leave the page. Returns how many left. */
export async function clearKeptTracks(u: Pick<User, "id">) {
  const r = await q.run(
    "UPDATE tracks SET set_cleared_at = ? WHERE user_id = ? AND decision = 'kept' AND set_cleared_at IS NULL AND deleted_at IS NULL",
    now(),
    u.id,
  );
  await audit(u.id, "set_cleared", `${r.changes} track${r.changes === 1 ? "" : "s"}`);
  return r.changes;
}

/** A word-for-word repeat of a reply inside this window is treated as the same reply. */
const REPLY_REPEAT_MS = 10 * 60_000;

/** What happened to a reply, for the reply box to say (owner, 25 Oct: a limited or repeated reply used to look sent). */
/** `refused`: nothing happened, so the text stays in the box to try again; the others close it. */
export type ReplyResult = { status: "sent" | "held" | "repeat" | "refused"; message: string };

/** Emails a sender on this desk, within every limit, the repeat guard and the approval hold. */
export async function sendReply(u: User, senderId: number, trackId: number | null, text: string): Promise<ReplyResult> {
  await trackUse(u.id, "reply");
  const s = await ownedSender(u, senderId);
  const body = cleanLines(text, 4000);
  if (!s) return { status: "refused", message: "Not sent: that sender isn't on this desk." };
  if (!body) return { status: "refused", message: "Write a message first." };
  // Replies are real email from our address: cap them so an account can't be used to mail people in bulk.
  const hourOk = await allow("reply_user", String(u.id), 60, 3_600_000);
  if (!hourOk || !(await allow("reply_to", `${u.id}:${s.id}`, 8, 86_400_000))) {
    await audit(u.id, "reply_limited", s.name, trackId);
    return {
      status: "refused",
      message: hourOk
        ? `Not sent: that's 8 replies to ${s.name} today, the most a day. Try again tomorrow.`
        : "Not sent: that's 60 replies this hour, the most in an hour. Try again later.",
    };
  }
  // Only this sender's own track: the reply email carries its private receipt link.
  const t = trackId ? await ownedTrack(u, trackId) : undefined;
  if (trackId && t?.sender_id !== s.id) return { status: "refused", message: "Not sent: that track isn't on this desk." };
  // A double tap or a retried form must not email the sender twice: the same reply from the same person to the same
  // sender and track goes out once in REPLY_REPEAT_MS (Codex review, phase B item 2).
  if (!(await claimOnce("reply", [u.id, u.actor_id ?? u.id, s.id, t?.id ?? null, body], REPLY_REPEAT_MS))) {
    return { status: "repeat", message: `Already sent: ${s.name} got this exact reply in the last 10 minutes.` };
  }
  // On a team desk with approval on, a member's reply waits for the approver instead of going out.
  if (await replyNeedsApproval(u)) {
    await asPerson(u.actor_id, () => holdReply(u, s.id, t?.id ?? null, body));
    await audit(u.id, "reply_held", s.name, trackId);
    return { status: "held", message: `Waiting for approval. It goes to ${s.name} once it's approved.` };
  }
  // The sender and track were found as the person (ownedSender, ownedTrack). The email is queued in the same transaction
  // as the track's "replied" mark, and the mail queue is the app's own, so this runs as the app on purpose.
  await asSystem(() => reply(u, s, t, body));
  await audit(u.id, "replied", s.name, trackId);
  return { status: "sent", message: `Reply emailed to ${s.name}.` };
}

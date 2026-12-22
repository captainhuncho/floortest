import { rateKey } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { fail, json } from "@/lib/api-v1";
import { decideReply } from "@/lib/app-replies";
import type { User } from "@/lib/db";
import { allow } from "@/lib/ratelimit";

/**
 * Send or turn down one waiting reply, for a desk appDesk already checked → { status, message }. 403 for someone who
 * isn't an approver; the same 404 for a reply that is missing, already decided, on another desk, or the person's own, and
 * for sending one about a track no longer on the desk.
 * A refusal (blocked sender, a copy from Projects) answers 200 with status "refused" and leaves the reply waiting.
 */
export async function decide(u: User, rawId: string, send: boolean) {
  if (!(await allow("app_reply_decide", rateKey(u), 120, 3_600_000))) return fail("Too many changes. Try again shortly.", 429);
  const id = appTrackId(rawId);
  if (!id) return fail("Not found", 404);
  const r = await decideReply(u, id, send);
  if (r === "not allowed") return fail("Only the approver, the owner or an A&R / Admin can do that.", 403);
  if (r === "not found") return fail("Not found", 404);
  return json(r);
}

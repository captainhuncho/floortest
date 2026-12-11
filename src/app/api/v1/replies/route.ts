import { appDesk, rateKey } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { repliesFor } from "@/lib/app-replies";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * Replies waiting for approval on this desk → { canApprove, waiting, recent }. An approver (the chosen approver, the
 * owner, A&R / Admins) gets every waiting reply; anyone else only their own. `waiting`: [{ id, author, sender, trackId,
 * title, body, createdAt, mine }], oldest first; `mine` replies show Withdraw, never Send it. `recent`: the person's own
 * replies decided in the last 7 days, [{ id, sender, trackId, title, status: "sent" | "rejected", decidedBy, decidedAt }].
 * Names only, never an email or account id; a teammate who left reads "Former teammate".
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_replies_read", rateKey(u), 600, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  return json(await repliesFor(u));
}

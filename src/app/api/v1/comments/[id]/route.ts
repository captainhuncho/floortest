import { appDesk, rateKey } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { asPerson, q } from "@/lib/db";
import { allow } from "@/lib/ratelimit";
import { removeComment, teamSize } from "@/lib/team";

export const runtime = "nodejs";

/**
 * Removes a team comment → { ok }. The website's deleteComment (removeComment): the author removes their own; the owner
 * and admins anyone's on their desk. A comment that is missing, on another desk, or not theirs to remove gets the same
 * "Not found", as does a desk without a team.
 */
export async function DELETE(req: Request, ctx: RouteContext<"/api/v1/comments/[id]">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_comment_delete", rateKey(u), 120, 3_600_000))) return fail("Too many changes. Try again shortly.", 429);
  const id = appTrackId((await ctx.params).id);
  if (!id || !(await teamSize(u.id))) return fail("Not found", 404);
  // Only a comment on this desk's live tracks (a deleted track's comments are gone from the list, so they stay put): removeComment's author branch alone would reach the person's own comment on
  // another desk they belong to, whatever desk the app named.
  const onDesk = await asPerson(u.actor_id, () =>
    q.get("SELECT 1 AS ok FROM track_comments c JOIN tracks t ON t.id = c.track_id WHERE c.id = ? AND t.user_id = ? AND t.deleted_at IS NULL", id, u.id),
  );
  if (!onDesk) return fail("Not found", 404);
  const r = await asPerson(u.actor_id, () => removeComment(u, id));
  if (!r.changes) return fail("Not found", 404);
  return json({ ok: true });
}

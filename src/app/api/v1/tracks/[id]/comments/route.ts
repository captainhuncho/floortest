import { appDesk, rateKey } from "@/lib/app-desk";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { teamComments, teamTrack } from "@/lib/app-team-track";
import { asPerson } from "@/lib/db";
import { allow } from "@/lib/ratelimit";
import { addComment } from "@/lib/team";

export const runtime = "nodejs";

/**
 * The team's comments on a track, oldest first: { comments: [{ id, body, author, createdAt, canDelete }] }. Team desks
 * only, read as the person (B8). Only the fields the screen shows: no email or account id. 600 reads an hour.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/comments">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_comments_read", rateKey(u), 600, 3_600_000))) return fail("Too many tries. Try again shortly.", 429);
  const comments = await teamComments(u, (await ctx.params).id);
  return comments ? json({ comments }) : fail("Not found", 404);
}

/**
 * A comment from the person on the team's desk: { body } → { ok }. The website's commentOnTrack: the "comment" limit
 * on the person (shared with the website), checked before the text; trimmed to 1000; plain text, never HTML.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/comments">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const t = await teamTrack(u, (await ctx.params).id);
  if (!t) return fail("Not found", 404);
  if (!(await allow("comment", String(u.actor_id), 120, 3_600_000))) return fail("Too many comments. Try again shortly.", 429);
  const raw = (await body(req)).body;
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return fail("Write something first.", 400);
  await asPerson(u.actor_id, () => addComment(u.actor_id, t, text));
  return json({ ok: true });
}

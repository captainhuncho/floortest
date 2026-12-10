import { appDesk } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { addProjectTrack, ADDS_PER_HOUR } from "@/lib/project-track-actions";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** POST: Add to review queue: the Projects track stays where it is; the desk gets its own copy in the queue, "From your projects". No receipt or email to anyone. Anyone on the desk may (Members too); another desk's track: "Not found". */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/projects/tracks/[trackId]/review">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_project_add", `${u.id}:${u.actor_id}`, ADDS_PER_HOUR, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  const id = appTrackId((await ctx.params).trackId);
  if (!id) return fail("Not found", 404);
  const r = await addProjectTrack(u, id, "review");
  if (!r.ok) return fail(r.error, r.status);
  return json({ trackId: r.trackId, already: r.already }, r.already ? 200 : 201);
}

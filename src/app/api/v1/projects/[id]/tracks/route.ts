import { appDesk } from "@/lib/app-desk";
import { appProjectTracks } from "@/lib/app-projects";
import { appTrackId } from "@/lib/app-track-id";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { getFolder } from "@/lib/library";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

const READS_PER_HOUR = 600;

/**
 * One project's tracks in the app, newest first, or with `none` the tracks in no project. Read only. A project that
 * isn't the person's, or is gone, gets the same "Not found" as a missing one.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/projects/[id]/tracks">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_project_tracks", `${u.id}:${u.actor_id}`, READS_PER_HOUR, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  const raw = (await ctx.params).id;
  if (raw === "none") return json({ tracks: await appProjectTracks(u, null) });
  // Project ids follow the same strict rule as track ids.
  const id = appTrackId(raw);
  if (!id || !(await getFolder(u, id))) return fail("Not found", 404);
  return json({ tracks: await appProjectTracks(u, id) });
}

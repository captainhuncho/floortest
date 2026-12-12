import { appDesk } from "@/lib/app-desk";
import { unauthorized } from "@/lib/api-v1";
import { notesGet, notesPost } from "@/lib/app-team-notes";

export const runtime = "nodejs";

/** Team notes on a project's own track (no sender, so the note is filed on the track alone): { notes }, newest first; POST { body } (up to 4,000 characters). Anyone on the desk reads and writes them (Members too); see src/lib/app-team-notes.ts. */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/projects/tracks/[trackId]/notes">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  return notesGet(u, "projectTrack", (await ctx.params).trackId);
}

export async function POST(req: Request, ctx: RouteContext<"/api/v1/projects/tracks/[trackId]/notes">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  return notesPost(req, u, "projectTrack", (await ctx.params).trackId);
}

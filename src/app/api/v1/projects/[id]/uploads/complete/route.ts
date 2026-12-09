import { appUserAgreed } from "@/lib/app-auth";
import { unauthorized } from "@/lib/api-v1";
import { appUploadComplete } from "@/lib/app-project-upload";

export const runtime = "nodejs";
/** Room for the virus check of a large file (up to 45 s in the request; a sleeping scanner means the file is held). */
export const maxDuration = 90;

/**
 * Adding music to a project from the app, step 2 (board #442): { uploadId, duration?, bpm?, peaks? }, with the same
 * {id} as step 1. The file is checked as on the website (it arrived whole at the size chosen, real WAV or MP3, virus
 * check) and added: 200 { track: { id, title, durationSec, status: "ready" } }. While the virus check waits: 202
 * { track: null, status: "scanning", message }. A retry answers the same track, never a second copy.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/projects/[id]/uploads/complete">) {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  return appUploadComplete(u, req, (await ctx.params).id);
}

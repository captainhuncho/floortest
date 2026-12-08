import { appUserAgreed } from "@/lib/app-auth";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { allow } from "@/lib/ratelimit";
import { IntakeError, UploadHeld } from "@/lib/intake";
import { completeLibraryUpload, libraryForUpload } from "@/lib/library";
import { readAnalysis } from "@/lib/submission";
import { APP_UPLOAD_DONES_PER_HOUR, HOUR, notFound, projectFrom, tooMany, trackView, notOwner, uploadProject } from "@/lib/app-project-upload";

export const runtime = "nodejs";
/** Room for the virus check of a large file (up to 45 s in the request; a sleeping scanner means the file is held). */
export const maxDuration = 90;

/** One answer for an upload that isn't this desk's or doesn't exist (as claimUpload words it). */
const GONE = "This upload took too long and expired. Upload the track again.";
/** The same words whatever held it: the app never learns the scanner's state. */
const HELD = "Received. We're checking it for viruses. It shows in the project as soon as it passes.";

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
  const refused = notOwner(u);
  if (refused) return refused;
  const project = await projectFrom(u, (await ctx.params).id);
  if (project === undefined) return notFound();
  const b = await body(req);
  const uploadId = String(b.uploadId ?? "").slice(0, 64);
  if (!(await allow("app_project_upload_done", String(u.actor_id), APP_UPLOAD_DONES_PER_HOUR, HOUR))) return tooMany("app_project_upload_done", String(u.actor_id), HOUR);
  const made = uploadId ? await libraryForUpload(u.id, uploadId) : undefined;
  if (made) return json({ track: await trackView(u.id, Number(made.id)) });
  // The upload must be this desk's and started for this project; another desk's or an unknown one gets one answer.
  const started = uploadId ? await uploadProject(u.id, uploadId) : undefined;
  if (started === undefined) return fail(GONE, 410);
  if (started !== project) return notFound();
  try {
    const row = await completeLibraryUpload(u, uploadId, readAnalysis(b));
    return json({ track: await trackView(u.id, Number(row.id)) });
  } catch (e) {
    if (e instanceof UploadHeld) return json({ track: null, status: "scanning", message: HELD }, 202);
    if (e instanceof IntakeError) return fail(e.status === 410 ? GONE : e.message, e.status);
    console.error("[v1:project-upload:complete]", e);
    return fail("The file arrived but couldn't be saved, so nothing was added. Upload it again.", 500);
  }
}

import { appUserAgreed } from "@/lib/app-auth";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { allow } from "@/lib/ratelimit";
import { IntakeError } from "@/lib/intake";
import { startLibraryUpload } from "@/lib/library";
import { APP_UPLOAD_STARTS_PER_HOUR, HOUR, notFound, projectFrom, titleFor, tooMany, typeMatches, notOwner } from "@/lib/app-project-upload";

export const runtime = "nodejs";

/**
 * Adding music to a project from the app, step 1 (board #442): { fileName, size, type?, title?, artist?, genre? }.
 * {id} is the project's id, or "none" for no project. Returns { uploadId, target: { url, method, headers } }: PUT the
 * file to target.url with target.headers (the link lasts 15 minutes and fits only that size and type), then call
 * …/uploads/complete. Same rules as the website's upload; a project that is gone or not yours is "Not found".
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/projects/[id]/uploads">) {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const refused = notOwner(u);
  if (refused) return refused;
  // The project first: a wrong one costs no upload slot and writes nothing.
  const project = await projectFrom(u, (await ctx.params).id);
  if (project === undefined) return notFound();
  const b = await body(req);
  const fileName = String(b.fileName ?? "");
  if (!typeMatches(fileName, b.type)) return fail("Only WAV and MP3 files are accepted.", 400);
  if (!(await allow("app_project_upload", String(u.actor_id), APP_UPLOAD_STARTS_PER_HOUR, HOUR))) return tooMany("app_project_upload", String(u.actor_id), HOUR);
  try {
    const r = await startLibraryUpload(u, {
      fileName,
      size: Number(b.size),
      title: titleFor(b.title, fileName),
      artist: typeof b.artist === "string" ? b.artist : "",
      genre: typeof b.genre === "string" ? b.genre : "",
      folderId: project,
    });
    return json({ uploadId: r.uploadId, target: { url: r.target.url, method: "PUT", headers: r.target.headers } });
  } catch (e) {
    // The desk's shared limit with the website (owner_upload, keyed on the desk).
    if (e instanceof IntakeError && e.status === 429) return tooMany("owner_upload", String(u.id), HOUR, e.message);
    if (e instanceof IntakeError) return fail(e.message, e.status);
    console.error("[v1:project-upload:start]", e);
    return fail("Couldn't start the upload. Nothing was saved. Try again.", 500);
  }
}

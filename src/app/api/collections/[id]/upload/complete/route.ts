import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/api-v1";
import { PUBLIC_JSON_MAX } from "@/lib/body-limit";
import { currentDeskForChange } from "@/lib/auth";
import { q } from "@/lib/db";
import { recordIncident } from "@/lib/incidents";
import { completeUpload, IntakeError, SaveUnknown, UploadHeld } from "@/lib/intake";
import { readAnalysis, readUploadId } from "@/lib/submission";

/** Room for the virus check of a large file (src/lib/scan.ts, up to 45 s in the request; a sleeping scanner means the file is held instead). */
export const maxDuration = 90;

export const runtime = "nodejs";

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Owner upload, step 2: the file is in storage. Checked like any send (real audio, right size), then added to the collection. */
export async function POST(req: Request, ctx: RouteContext<"/api/collections/[id]/upload/complete">) {
  const u = await currentDeskForChange();
  if (u instanceof Response) return u;
  if (!u) return bad("Sign in again.", 401);
  // On a team desk, adding tracks is for the owner and admins; members review.
  if (u.role === "member") return bad("Only the owner or an A&R / Admin can add tracks here.", 403);
  const id = Number((await ctx.params).id) || 0;
  if (!(await q.get("SELECT 1 FROM collections WHERE id = ? AND user_id = ?", id, u.id))) return bad("Not found", 404);
  const read = await readJsonObject(req, PUBLIC_JSON_MAX);
  if (read === "too big") return Response.json({ error: "That request is too big." }, { status: 413 });
  const body = read ?? {};
  try {
    const track = await completeUpload(u, readUploadId(body), readAnalysis(body));
    return NextResponse.json({ id: track.id });
  } catch (e) {
    if (e instanceof UploadHeld) return NextResponse.json({ held: true, message: e.message }, { status: 202 });
    if (e instanceof IntakeError) return bad(e.message, e.status);
    console.error("[owner-upload:complete]", e);
    if (e instanceof SaveUnknown) {
      const first = e.cause;
      await recordIncident("upload_failed", `Own upload by @${u.handle} failed`, first instanceof Error ? `${first.message}\n${first.stack ?? ""}` : String(first), "/api/collections/upload/complete");
      // No Delivered email for the owner's own uploads: the collection itself is where to look.
      return bad("We couldn't check whether your track was added. Look in the collection before you upload it again.", 500);
    }
    return bad("The file arrived but couldn't be saved, so nothing was added. Upload it again.", 500);
  }
}

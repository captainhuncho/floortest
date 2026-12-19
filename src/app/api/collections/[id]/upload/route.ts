import { plainBody } from "@/lib/submission";
import { asNumber, asText } from "@/lib/clean-text";
import { NextResponse } from "next/server";
import { currentDeskForChange } from "@/lib/auth";
import { IntakeError, startOwnerUpload } from "@/lib/intake";

export const runtime = "nodejs";

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/**
 * Owner upload, step 1: the signed-in owner adds a WAV/MP3 to one of their own collections. Returns where to upload
 * it; the bytes go straight to storage. Ownership is checked here and again at /complete. Nobody else can use this:
 * everyone else sends through the owner's link.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/collections/[id]/upload">) {
  const u = await currentDeskForChange();
  if (u instanceof Response) return u;
  if (!u) return bad("Sign in again.", 401);
  // On a team desk, adding tracks is for the owner and admins; members review.
  if (u.role === "member") return bad("Only the owner or an A&R / Admin can add tracks here.", 403);
  const body = plainBody(await req.json().catch(() => null));
  try {
    const r = await startOwnerUpload(u, Number((await ctx.params).id) || 0, {
      fileName: asText(body.fileName),
      size: asNumber(body.size),
      title: asText(body.title),
      artist: asText(body.artist),
      genre: asText(body.genre),
      rights: body.rights === true,
    });
    return NextResponse.json(r);
  } catch (e) {
    if (e instanceof IntakeError) return bad(e.message, e.status);
    console.error("[owner-upload:start]", e);
    return bad("Couldn't start the upload. Nothing was saved. Try again.", 500);
  }
}

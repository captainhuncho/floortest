import { appDesk, rateKey } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { fail, unauthorized } from "@/lib/api-v1";
import { libraryFileAccess } from "@/lib/file-access";
import { allow } from "@/lib/ratelimit";
import { storage } from "@/lib/storage";
import { waveformValues } from "@/lib/waveform-values";

export const runtime = "nodejs";

/** Plays per person per hour: a set's worth of skipping, never a loop. */
const PLAYS_PER_HOUR = 600;

/**
 * Plays one of the desk's own Projects tracks in the app: a short-lived signed link to the file (no storage keys on the
 * phone) and its waveform, checked as the person, with the same fingerprint hold as the website. Not theirs or missing: "Not found".
 */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/projects/tracks/[trackId]/audio">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_project_audio", rateKey(u), PLAYS_PER_HOUR, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  const f = await libraryFileAccess(u, appTrackId((await ctx.params).trackId));
  if (!f) return fail("Not found", 404);
  const store = await storage();
  const signed = await store.signedGetUrl(f.key, { contentType: f.mime, expiresIn: f.maxLinkSeconds });
  if (signed) return Response.json({ url: signed, expiresIn: f.maxLinkSeconds, peaks: waveformValues(f.peaks) }, { headers: { "Cache-Control": "no-store" } });
  // Local development (no bucket): stream from disk.
  const { body } = await store.stream(f.key);
  return new Response(body, { headers: { "Content-Type": f.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" } });
}

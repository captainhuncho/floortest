import { appDesk } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { crateFileName } from "@/lib/crate";
import { fileAccess } from "@/lib/file-access";
import { allow } from "@/lib/ratelimit";
import { storage } from "@/lib/storage";

export const runtime = "nodejs";

/**
 * A short-lived signed link to a track's original, named as in a crate download. It does not mark the track
 * Downloaded: the app calls /downloaded once the file is saved on the phone (the published definition: the whole
 * file arrived).
 */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/download">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_download", `${u.id}:${u.actor_id}`, 120, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  // Strict, like #850's appTrackId: digits only, no leading zero, at most 12; anything else ("1e3", "01") is not found.
  const raw = (await ctx.params).id;
  const id = /^[1-9]\d{0,11}$/.test(raw) ? Number(raw) : 0;
  if (!id) return fail("Not found", 404);
  const f = await fileAccess(u, "download", id);
  if (!f) return fail("Not found", 404);
  const fileName = crateFileName(f.track);
  const url = await (await storage()).signedGetUrl(f.key, { filename: fileName, contentType: f.mime, expiresIn: f.maxLinkSeconds });
  // Local development has no bucket to sign for.
  if (!url) return fail("Downloads need file storage.", 503);
  return json({ url, expiresIn: f.maxLinkSeconds, fileName });
}

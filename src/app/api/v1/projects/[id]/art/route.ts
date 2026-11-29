import { appUserAgreed } from "@/lib/app-auth";
import { servableArt } from "@/lib/app-projects";
import { appTrackId } from "@/lib/app-track-id";
import { fail, unauthorized } from "@/lib/api-v1";
import { thumbResponse, wantsThumb } from "@/lib/art-thumb";
import { asPerson, q } from "@/lib/db";
import { quarantined } from "@/lib/file-digests";
import { IMAGE_TYPES, type ImageKind } from "@/lib/images";
import { allow } from "@/lib/ratelimit";
import { storage } from "@/lib/storage";

export const runtime = "nodejs";

/** As other artwork in the app: a short link, so access that ends (a teammate removed) ends with it. */
const LINK_SECONDS = 300;
/** Image loads per person per hour: a screen of tiles, scrolled and refreshed. */
const READS_PER_HOUR = 1200;

/**
 * A project's own cover art in the app (code name: library_folders art_key). Only the person's own projects; anything
 * not theirs, missing, without a cover or held by the fingerprint check gets one answer.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/projects/[id]/art">) {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_project_art", String(u.id), READS_PER_HOUR, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  const id = appTrackId((await ctx.params).id);
  const row = id
    ? await asPerson(u.actor_id, () => q.get<{ art_key: string | null }>("SELECT art_key FROM library_folders WHERE id = ? AND user_id = ?", id, u.id))
    : undefined;
  const key = row?.art_key;
  if (!key || !servableArt(key) || (await quarantined(key))) return fail("Not found", 404);
  const mime = IMAGE_TYPES[key.split(".").pop() as ImageKind];
  const keep = Math.floor(LINK_SECONDS * 0.8);
  if (wantsThumb(req)) return thumbResponse(key, keep);
  const store = await storage();
  const signed = await store.signedGetUrl(key, { contentType: mime, expiresIn: LINK_SECONDS });
  if (signed) return new Response(null, { status: 302, headers: { Location: signed, "Cache-Control": `private, max-age=${keep}` } });
  const head = await store.head(key);
  if (!head) return fail("Not found", 404);
  const { body } = await store.stream(key);
  return new Response(body, {
    headers: {
      "Content-Type": mime,
      "Content-Length": String(head.size),
      "Content-Disposition": "inline",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": `private, max-age=${keep}`,
    },
  });
}

import { appDesk } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { fail, unauthorized } from "@/lib/api-v1";
import { allow } from "@/lib/ratelimit";
import { LARGE_QUALITY, LARGE_SIDE, originalResponse, thumbResponse, wantsLarge, wantsOriginal, wantsThumb } from "@/lib/art-thumb";
import { fileAccess } from "@/lib/file-access";
import { IMAGE_TYPES } from "@/lib/images";
import { storage } from "@/lib/storage";

export const runtime = "nodejs";

const IMAGE_MIMES = new Set<string>(Object.values(IMAGE_TYPES));
/** Image loads per person per hour, like project and callout covers: a Queue of cards, scrolled and refreshed. */
const READS_PER_HOUR = 1200;

/**
 * A track's artwork in the app, with the same check as the website's (src/app/api/track-art/[ref]/route.ts): the
 * person's own desk, not deleted, not held by the fingerprint check. `?size=thumb` answers a small WebP, `?size=large` a
 * 1080px one at high quality for Queue cards, `?size=original` the stored artwork as stored (board #425). Anything not theirs, missing or held gets one answer.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/art">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_track_art", `${u.id}:${u.actor_id}`, READS_PER_HOUR, 3_600_000))) {
    const slow = fail("Too many requests. Try again shortly.", 429, { retryAfter: 60 });
    slow.headers.set("Retry-After", "60");
    return slow;
  }
  const f = await fileAccess(u, "art", appTrackId((await ctx.params).id));
  // Only the three image types are ever served (never SVG or a guessed type).
  if (!f || !IMAGE_MIMES.has(f.mime)) return fail("Not found", 404);
  const keep = Math.max(0, Math.floor(f.maxLinkSeconds * 0.8));
  if (wantsThumb(req)) return thumbResponse(f.key, keep);
  if (wantsLarge(req)) return thumbResponse(f.key, keep, LARGE_SIDE, LARGE_QUALITY);
  if (wantsOriginal(req)) return originalResponse(f.key, f.mime, `private, max-age=${keep}`);
  const store = await storage();
  // A short-lived link, as on the website, so access that ends (a teammate removed) ends with it.
  const signed = await store.signedGetUrl(f.key, { contentType: f.mime, expiresIn: f.maxLinkSeconds });
  if (signed) return new Response(null, { status: 302, headers: { Location: signed, "Cache-Control": `private, max-age=${keep}` } });
  const head = await store.head(f.key);
  if (!head) return fail("Not found", 404);
  const { body } = await store.stream(f.key);
  return new Response(body, {
    headers: {
      "Content-Type": f.mime,
      "Content-Length": String(head.size),
      "Content-Disposition": "inline",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": `private, max-age=${keep}`,
    },
  });
}

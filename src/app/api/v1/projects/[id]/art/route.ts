import { atLeast } from "@/lib/account-members";
import { appDesk } from "@/lib/app-desk";
import { appProjectArt, servableArt } from "@/lib/app-projects";
import { appTrackId } from "@/lib/app-track-id";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { LARGE_QUALITY, LARGE_SIDE, originalResponse, thumbResponse, wantsLarge, wantsOriginal, wantsThumb } from "@/lib/art-thumb";
import { clearFolderArt, COVER_UPLOADS_PER_MINUTE, readCover, storeFolderArt } from "@/lib/cover-upload";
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
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_project_art", `${u.id}:${u.actor_id}`, READS_PER_HOUR, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  const id = appTrackId((await ctx.params).id);
  const row = id
    ? await asPerson(u.actor_id, () => q.get<{ art_key: string | null }>("SELECT art_key FROM library_folders WHERE id = ? AND user_id = ?", id, u.id))
    : undefined;
  const key = row?.art_key;
  if (!key || !servableArt(key) || (await quarantined(key))) return fail("Not found", 404);
  const mime = IMAGE_TYPES[key.split(".").pop() as ImageKind];
  const keep = Math.floor(LINK_SECONDS * 0.8);
  if (wantsThumb(req)) return thumbResponse(key, keep);
  if (wantsLarge(req)) return thumbResponse(key, keep, LARGE_SIDE, LARGE_QUALITY);
  if (wantsOriginal(req)) return originalResponse(key, mime, `private, max-age=${keep}`);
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

const GONE = "That project isn't there any more.";
const DENIED = "Ask an A&R / Admin to change covers.";

/** The person's own project, for changing its cover: owner and A&R / Admin only, like renaming it on the website. */
async function ownProject(req: Request, raw: string) {
  const u = await appDesk(req, "admin");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!atLeast(u.role, "admin")) return fail(DENIED, 403);
  if (!(await allow("app_cover_art", `${u.id}:${u.actor_id}`, COVER_UPLOADS_PER_MINUTE, 60_000))) {
    const r = fail("Too many changes. Try again shortly.", 429, { retryAfter: 60 });
    r.headers.set("Retry-After", "60");
    return r;
  }
  const id = appTrackId(raw);
  const row = id ? await asPerson(u.actor_id, () => q.get<{ id: number }>("SELECT id FROM library_folders WHERE id = ? AND user_id = ?", id, u.id)) : undefined;
  return row ? { u, id: Number(row.id) } : fail(GONE, 404);
}

/**
 * POST a multipart `file`: the project's cover. The website's rules (src/lib/cover-upload.ts): 4 MB read with a hard
 * cap, JPG/PNG/WebP by its bytes, re-encoded to WebP, fingerprint recorded. Answers the new `art` link.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/projects/[id]/art">) {
  const own = await ownProject(req, (await ctx.params).id);
  if (own instanceof Response) return own;
  const opt = await readCover(req);
  if (!(opt instanceof Uint8Array)) return fail(opt.error, opt.status);
  const key = await storeFolderArt("project", own.id, own.u.id, opt);
  if (key === null) return fail(GONE, 404);
  return json({ art: appProjectArt(own.id, key) });
}

/** DELETE takes the cover off; the old file is deleted. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/v1/projects/[id]/art">) {
  const own = await ownProject(req, (await ctx.params).id);
  if (own instanceof Response) return own;
  if (!(await clearFolderArt("project", own.id, own.u.id))) return fail(GONE, 404);
  return json({ art: null });
}

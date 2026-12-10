import { canRunCallouts } from "@/lib/account-members";
import { appDesk } from "@/lib/app-desk";
import { appCollectionArt } from "@/lib/app-covers";
import { CALLOUTS_DENIED, tooManyCalloutChanges } from "@/lib/app-callouts";
import { appTrackId } from "@/lib/app-track-id";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { LARGE_QUALITY, LARGE_SIDE, originalResponse, thumbResponse, wantsLarge, wantsOriginal, wantsThumb } from "@/lib/art-thumb";
import { clearCollectionArt, COVER_UPLOADS_PER_MINUTE, readCover, storeCollectionArt } from "@/lib/cover-upload";
import { asPerson, q, type Collection } from "@/lib/db";
import { quarantined } from "@/lib/file-digests";
import { IMAGE_TYPES, type ImageKind } from "@/lib/images";
import { allow } from "@/lib/ratelimit";
import { storage } from "@/lib/storage";

export const runtime = "nodejs";

/** As track artwork in the app: a short link, so access that ends (a teammate removed) ends with it. */
const LINK_SECONDS = 300;

/**
 * A callout's own cover art in the app (code name: collection art_key). Only the person's own collections (the website's public link page is not
 * served here); anything not theirs, missing, without artwork or held by the fingerprint check gets one answer.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/collections/[id]/art">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  // Collection ids follow the same strict rule as track ids.
  const id = appTrackId((await ctx.params).id);
  const row = id
    ? await asPerson(u.actor_id, () => q.get<{ art_key: string | null }>("SELECT art_key FROM collections WHERE id = ? AND user_id = ?", id, u.id))
    : undefined;
  const key = row?.art_key;
  if (!key || (await quarantined(key))) return fail("Not found", 404);
  const mime: string | undefined = IMAGE_TYPES[key.split(".").pop() as ImageKind];
  if (!mime) return fail("Not found", 404);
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

const GONE = "Callout not found.";

/** The person's own callout, for changing its cover: the same rule as editing it (owner, A&R / Admin, or a Member let run callouts). */
async function ownCallout(req: Request, raw: string) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await canRunCallouts(u))) return fail(CALLOUTS_DENIED, 403);
  if (!(await allow("app_cover_art", `${u.id}:${u.actor_id}`, COVER_UPLOADS_PER_MINUTE, 60_000))) return tooManyCalloutChanges();
  const id = appTrackId(raw);
  const c = id
    ? await asPerson(u.actor_id, () => q.get<Pick<Collection, "id" | "name" | "art_key">>("SELECT id, name, art_key FROM collections WHERE id = ? AND user_id = ?", id, u.id))
    : undefined;
  return c ? { u, c } : fail(GONE, 404);
}

/**
 * POST a multipart `file`: the callout's cover. The website's rules (src/lib/cover-upload.ts): 4 MB read with a hard
 * cap, JPG/PNG/WebP by its bytes, re-encoded to WebP, fingerprint recorded. Answers the new `art` link.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/collections/[id]/art">) {
  const own = await ownCallout(req, (await ctx.params).id);
  if (own instanceof Response) return own;
  const opt = await readCover(req);
  if (!(opt instanceof Uint8Array)) return fail(opt.error, opt.status);
  const key = await storeCollectionArt(own.c, own.u.id, opt);
  return json({ art: appCollectionArt(own.c.id, key) });
}

/** DELETE takes the cover off; the file goes through the deletion queue. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/v1/collections/[id]/art">) {
  const own = await ownCallout(req, (await ctx.params).id);
  if (own instanceof Response) return own;
  await clearCollectionArt(own.c, own.u.id);
  return json({ art: null });
}

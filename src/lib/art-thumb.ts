import "server-only";
import { optimizeImage } from "./image-optimize";
import { storage } from "./storage";

/**
 * Small artwork for list rows and grid tiles (option 57 I; owner's app-speed rule: images at the size they're shown).
 * The art routes answer `?size=thumb` with a 192px WebP (a 96px tile at 2x), made on request from the stored artwork.
 * Nothing extra is stored, so there is no second file to delete when the artwork goes. Callers run their own access
 * check first; this only resizes.
 */
export const THUMB_SIDE = 192;
/**
 * Tiles, headers and Queue cards in the app (board #411; owner 8 Dec, option 1): `?size=large` gives up to 1080px on the
 * longest side, as WebP at high quality, made from the full-size stored file and served by the route itself. Only a
 * picture that fills the screen asks for `?size=original`.
 */
export const LARGE_SIDE = 1080;
export const LARGE_QUALITY = 90;
/** Stored artwork is re-encoded at up to 4000px (board #425), a few MB at most; anything bigger isn't resized here. */
const MAX_SOURCE_BYTES = 16 * 1024 * 1024;

export const wantsThumb = (req: Request) => new URL(req.url).searchParams.get("size") === "thumb";
export const wantsLarge = (req: Request) => new URL(req.url).searchParams.get("size") === "large";
export const wantsOriginal = (req: Request) => new URL(req.url).searchParams.get("size") === "original";

/**
 * `?size=original` (board #425): the stored artwork exactly as stored, streamed by the route itself (no redirect, no
 * re-encode), with the caller's own Cache-Control. Callers run their own access check first. 404 when it's gone.
 */
export async function originalResponse(key: string, contentType: string, cacheControl: string): Promise<Response> {
  const store = await storage();
  const head = await store.head(key);
  if (!head || head.size <= 0) return new Response("Not found", { status: 404 });
  const { body } = await store.stream(key);
  return new Response(body, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(head.size),
      "Content-Disposition": "inline",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": cacheControl,
    },
  });
}

/**
 * The artwork at `key` as a WebP at most `side` px (192 by default), or 404. `maxAge`: how long the browser may keep it
 * (no longer than access lasts). `quality`: the WebP quality (82 by default; LARGE_QUALITY for ?size=large).
 */
export async function thumbResponse(key: string, maxAge: number, side = THUMB_SIDE, quality?: number): Promise<Response> {
  const store = await storage();
  const head = await store.head(key);
  if (!head || head.size <= 0 || head.size > MAX_SOURCE_BYTES) return new Response("Not found", { status: 404 });
  const small = await optimizeImage(await store.read(key, 0, head.size - 1), side, { quality }).catch(() => null);
  if (!small) return new Response("Not found", { status: 404 });
  return new Response(small, {
    headers: { "Content-Type": "image/webp", "Content-Length": String(small.byteLength), "Cache-Control": `private, max-age=${maxAge}`, "X-Content-Type-Options": "nosniff" },
  });
}

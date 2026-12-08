import "server-only";
import { optimizeImage } from "./image-optimize";
import { storage } from "./storage";

/**
 * Small artwork for list rows and grid tiles (option 57 I; owner's app-speed rule: images at the size they're shown).
 * The art routes answer `?size=thumb` with a 192px WebP (a 96px tile at 2x), made on request from the stored artwork,
 * which upload already shrank to at most 1000px. Nothing extra is stored, so there is no second file to delete when
 * the artwork goes. Callers run their own access check first; this only resizes.
 */
export const THUMB_SIDE = 192;
/**
 * Full-screen covers in the app (board #411): `?size=large` gives up to 1080px on the longest side, as WebP, served by
 * the route itself. Stored artwork is at most 1000px and is never enlarged, so this is the stored size, re-encoded.
 */
export const LARGE_SIDE = 1080;
/** Stored artwork is already re-encoded and small; anything bigger than this isn't resized here. */
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;

export const wantsThumb = (req: Request) => new URL(req.url).searchParams.get("size") === "thumb";
export const wantsLarge = (req: Request) => new URL(req.url).searchParams.get("size") === "large";

/**
 * The artwork at `key` as a WebP at most `side` px (192 by default), or 404. `maxAge`: how long the browser may keep it
 * (no longer than access lasts).
 */
export async function thumbResponse(key: string, maxAge: number, side = THUMB_SIDE): Promise<Response> {
  const store = await storage();
  const head = await store.head(key);
  if (!head || head.size <= 0 || head.size > MAX_SOURCE_BYTES) return new Response("Not found", { status: 404 });
  const small = await optimizeImage(await store.read(key, 0, head.size - 1), side).catch(() => null);
  if (!small) return new Response("Not found", { status: 404 });
  return new Response(small, {
    headers: { "Content-Type": "image/webp", "Content-Length": String(small.byteLength), "Cache-Control": `private, max-age=${maxAge}`, "X-Content-Type-Options": "nosniff" },
  });
}

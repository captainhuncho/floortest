import { userByHandle } from "@/lib/desk";
import { quarantined } from "@/lib/file-digests";
import { storage } from "@/lib/storage";
import { allow, ipFrom } from "@/lib/ratelimit";
import { originalResponse, wantsOriginal } from "@/lib/art-thumb";

export const runtime = "nodejs";

const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

/**
 * Public: the cover on a receiver's link. The URL carries ?v=<key> and each upload gets a new key. Every answer is
 * cached for an hour at most: a held or taken-down cover keeps its key, so it must stop showing within the hour. `?size=original` (board #425) streams the stored picture itself, never a redirect.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/cover/[handle]">) {
  // Public and open to anyone before launch too: a connection gets 30 a minute, like the QR code (Safety follow-up to #503).
  if (!(await allow("cover", ipFrom(req.headers), 30, 60_000))) return new Response("Too many requests", { status: 429 });
  const u = await userByHandle((await ctx.params).handle);
  // A cover that failed its fingerprint check is held back, like every other stored file.
  if (!u?.cover_key || (await quarantined(u.cover_key))) return new Response("Not found", { status: 404 });
  const type = TYPES[u.cover_key.split(".").pop() ?? ""] ?? "application/octet-stream";
  // An hour, like the redirect below: a cover that is held or taken down keeps its key, so a longer cache here would
  // keep showing it to anyone who already loaded it.
  if (wantsOriginal(req)) return originalResponse(u.cover_key, type, "public, max-age=3600");
  const store = await storage();
  const signed = await store.signedGetUrl(u.cover_key, { contentType: type, expiresIn: 86_400 });
  if (signed) return new Response(null, { status: 302, headers: { Location: signed, "Cache-Control": "public, max-age=3600" } });
  const head = await store.head(u.cover_key);
  if (!head) return new Response("Not found", { status: 404 });
  const { body } = await store.stream(u.cover_key);
  return new Response(body, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(head.size),
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

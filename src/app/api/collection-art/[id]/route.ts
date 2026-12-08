import { NextResponse } from "next/server";
import { currentDeskForChange, currentUser, viewingAs } from "@/lib/auth";
import { canRunCallouts } from "@/lib/account-members";
import { clearCollectionArt, readCover, storeCollectionArt } from "@/lib/cover-upload";
import { q, type Collection } from "@/lib/db";
import { activeCollection } from "@/lib/desk";
import { IMAGE_TYPES as TYPES } from "@/lib/images";
import { storage } from "@/lib/storage";
import { quarantined } from "@/lib/file-digests";
import { thumbResponse, wantsThumb } from "@/lib/art-thumb";
import { allow, ipFrom } from "@/lib/ratelimit";

/** Public reads per connection per minute, like the link cover (/api/cover): each can re-encode a large stored file. */
const PUBLIC_READS_PER_MINUTE = 30;
const tooMany = () => new Response("Too many requests", { status: 429, headers: { "Retry-After": "60" } });

export const runtime = "nodejs";

const collectionOf = async (raw: string) => q.get<Pick<Collection, "id" | "user_id" | "name" | "art_key">>("SELECT id, user_id, name, art_key FROM collections WHERE id = ?", Number(raw) || 0);

/** The owner's collection, for changing its artwork (never during a read-only support "view as", never from a lost team desk). */
async function ownCollection(raw: string) {
  if (await viewingAs()) return null;
  const user = await currentDeskForChange();
  if (user instanceof Response) return user;
  // Changing artwork is running the callout: an unticked Member is refused (owner, 16 Nov).
  if (user && user.role === "member" && !(await canRunCallouts(user))) return Response.json({ error: "Ask an A&R / Admin to let you run callouts." }, { status: 403 });
  const c = user ? await collectionOf(raw) : undefined;
  return user && c && c.user_id === user.id ? { user, c } : null;
}

/** Upload or replace a collection's artwork (JPG, PNG or WebP, up to 4 MB, checked by its bytes). */
export async function POST(req: Request, ctx: RouteContext<"/api/collection-art/[id]">) {
  const own = await ownCollection((await ctx.params).id);
  if (own instanceof Response) return own;
  if (!own) return NextResponse.json({ error: "That collection isn't on your desk any more. Reload the page." }, { status: 404 });
  const opt = await readCover(req);
  if (!(opt instanceof Uint8Array)) return NextResponse.json({ error: opt.error }, { status: opt.status });
  await storeCollectionArt(own.c, own.user.id, opt);
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/collection-art/[id]">) {
  const own = await ownCollection((await ctx.params).id);
  if (own instanceof Response) return own;
  if (!own) return NextResponse.json({ error: "That collection isn't on your desk any more. Reload the page." }, { status: 404 });
  await clearCollectionArt(own.c, own.user.id);
  return NextResponse.json({ ok: true });
}

/**
 * The artwork: for its owner, or for anyone while the collection is the one their link is receiving into (it shows
 * on the public link page). The URL carries ?v=<key>, so responses can be cached hard.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/collection-art/[id]">) {
  const viewer = await currentUser();
  // Signed out: limited per connection before any other work (board #425: a thumb now re-encodes a file of up to
  // 4000px). Signed-in desks are limited below unless the callout is their own.
  const limited = () => allow("collection-art", ipFrom(req.headers), PUBLIC_READS_PER_MINUTE, 60_000);
  if (!viewer && !(await limited())) return tooMany();
  const c = await collectionOf((await ctx.params).id);
  if (!c?.art_key) return new Response("Not found", { status: 404 });
  const owner = await q.get<{ active_collection_id: number | null }>("SELECT active_collection_id FROM users WHERE id = ? AND suspended_at IS NULL", c.user_id);
  const isPublic = !!owner && (await activeCollection(owner))?.id === c.id;
  if (!isPublic && viewer?.id !== c.user_id) return new Response("Not found", { status: 404 });
  if (viewer && viewer.id !== c.user_id && !(await limited())) return tooMany();
  // Artwork that failed its fingerprint check is held back, like every other stored file.
  if (await quarantined(c.art_key)) return new Response("Not found", { status: 404 });
  // ?size=thumb: a small copy for list rows and tiles, after the same checks, kept as long as the redirect would be.
  if (wantsThumb(req)) return thumbResponse(c.art_key, 600);
  const store = await storage();
  const type = TYPES[c.art_key.split(".").pop() as keyof typeof TYPES] ?? "application/octet-stream";
  // Private artwork: an hour-long link, like the audio, so access that ends (a teammate removed) ends within the hour.
  // The redirect is kept for 10 minutes, well inside the link's life.
  const signed = await store.signedGetUrl(c.art_key, { contentType: type, expiresIn: 3600 });
  if (signed) return new Response(null, { status: 302, headers: { Location: signed, "Cache-Control": "private, max-age=600" } });
  const head = await store.head(c.art_key);
  if (!head) return new Response("Not found", { status: 404 });
  const { body } = await store.stream(c.art_key);
  return new Response(body, { headers: { "Content-Type": type, "Content-Length": String(head.size), "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
}

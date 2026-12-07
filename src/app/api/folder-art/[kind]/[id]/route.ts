import { NextResponse } from "next/server";
import { atLeast } from "@/lib/account-members";
import { currentDeskForChange, currentUser, viewingAs } from "@/lib/auth";
import { thumbResponse, wantsThumb } from "@/lib/art-thumb";
import { clearFolderArt, COVER_UPLOADS_PER_MINUTE, readCover, storeFolderArt } from "@/lib/cover-upload";
import { quarantined } from "@/lib/file-digests";
import { artRow, isArtKind, type ArtKind } from "@/lib/folder-art";
import { IMAGE_TYPES as TYPES } from "@/lib/images";
import { allow } from "@/lib/ratelimit";
import { storage } from "@/lib/storage";

export const runtime = "nodejs";

const GONE = "That isn't on your desk any more. Reload the page.";
const MEMBER = "Ask an A&R / Admin to change covers.";

/** The project or folder on the signed-in desk, for changing its cover. Each handler then refuses Members: owner and A&R / Admin only, like renaming or deleting it. */
async function own(params: Promise<{ kind: string; id: string }>) {
  const { kind, id } = await params;
  if (!isArtKind(kind) || (await viewingAs())) return null;
  const user = await currentDeskForChange();
  if (user instanceof Response) return user;
  if (!user) return null;
  const row = await artRow(kind, Number(id));
  return row && row.user_id === user.id ? { user, kind: kind as ArtKind, row } : null;
}

/** Upload or replace the cover (JPG, PNG or WebP, up to 8 MB, checked by its bytes, stored as WebP). */
export async function POST(req: Request, ctx: RouteContext<"/api/folder-art/[kind]/[id]">) {
  const o = await own(ctx.params);
  if (o instanceof Response) return o;
  if (!o) return NextResponse.json({ error: GONE }, { status: 404 });
  const { user } = o;
  if (!atLeast(user.role, "admin")) return NextResponse.json({ error: MEMBER }, { status: 403 });
  // Each upload decodes up to 8 MB: 30 a minute per person, like the collection cover route.
  if (!(await allow("folder-art", String(user.actor_id), COVER_UPLOADS_PER_MINUTE, 60_000))) return new Response("Too many requests", { status: 429, headers: { "Retry-After": "60" } });
  const opt = await readCover(req);
  if (!(opt instanceof Uint8Array)) return NextResponse.json({ error: opt.error }, { status: opt.status });
  if ((await storeFolderArt(o.kind, o.row.id, user.id, opt)) === null) return NextResponse.json({ error: GONE }, { status: 404 });
  return NextResponse.json({ ok: true });
}

/** Back to the plain tile. */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/folder-art/[kind]/[id]">) {
  const o = await own(ctx.params);
  if (o instanceof Response) return o;
  if (!o) return NextResponse.json({ error: GONE }, { status: 404 });
  const { user } = o;
  if (!atLeast(user.role, "admin")) return NextResponse.json({ error: MEMBER }, { status: 403 });
  if (!(await clearFolderArt(o.kind, o.row.id, user.id))) return NextResponse.json({ error: GONE }, { status: 404 });
  return NextResponse.json({ ok: true });
}

/** The cover, for anyone working the desk it belongs to (Members too: they can open projects); nobody else. */
export async function GET(req: Request, ctx: RouteContext<"/api/folder-art/[kind]/[id]">) {
  const { kind, id } = await ctx.params;
  const row = isArtKind(kind) ? await artRow(kind, Number(id)) : null;
  if (!row?.art_key) return new Response("Not found", { status: 404 });
  const viewer = await currentUser();
  if (viewer?.id !== row.user_id) return new Response("Not found", { status: 404 });
  if (await quarantined(row.art_key)) return new Response("Not found", { status: 404 });
  if (wantsThumb(req)) return thumbResponse(row.art_key, 600);
  const store = await storage();
  // Private: an hour-long link, so access that ends (a teammate removed) ends within the hour; the redirect is kept 10 minutes.
  const signed = await store.signedGetUrl(row.art_key, { contentType: TYPES.webp, expiresIn: 3600 });
  if (signed) return new Response(null, { status: 302, headers: { Location: signed, "Cache-Control": "private, max-age=600" } });
  const head = await store.head(row.art_key);
  if (!head) return new Response("Not found", { status: 404 });
  const { body } = await store.stream(row.art_key);
  return new Response(body, { headers: { "Content-Type": TYPES.webp, "Content-Length": String(head.size), "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
}

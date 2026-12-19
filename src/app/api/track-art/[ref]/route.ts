import { fileAccess } from "@/lib/file-access";
import { readJsonObject } from "@/lib/api-v1";
import { PUBLIC_JSON_MAX } from "@/lib/body-limit";
import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { storage } from "@/lib/storage";
import { attachTrackArt } from "@/lib/track-art";
import { thumbResponse, wantsThumb } from "@/lib/art-thumb";

export const runtime = "nodejs";

/**
 * The sender attaches optional artwork to a track they just sent (`ref` is its receipt token): see src/lib/track-art.ts.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/track-art/[ref]">) {
  const read = await readJsonObject(req, PUBLIC_JSON_MAX);
  if (read === "too big") return Response.json({ error: "That request is too big." }, { status: 413 });
  const body = (read ?? {}) as { type?: string; size?: number; done?: boolean };
  const r = await attachTrackArt((await ctx.params).ref, body);
  return NextResponse.json(r.body, { status: r.status });
}

/** The artwork, for the receiver only (`ref` is the track id). The URL carries ?v=<key>, so it can be cached. */
export async function GET(req: Request, ctx: RouteContext<"/api/track-art/[ref]">) {
  const f = await fileAccess(await currentUser(), "art", Number((await ctx.params).ref) || 0);
  if (!f) return new Response("Not found", { status: 404 });
  const keep = Math.max(0, Math.floor(f.maxLinkSeconds * 0.8));
  // ?size=thumb: a small copy for list rows and tiles, after the same check, kept no longer than the link would be.
  if (wantsThumb(req)) return thumbResponse(f.key, keep);
  const type = f.mime;
  const store = await storage();
  // Private artwork: a short-lived link, like the audio (f.maxLinkSeconds), so access that ends (a teammate removed)
  // ends with it. The browser keeps the redirect for less than the link's life, so it never reuses a dead link.
  const signed = await store.signedGetUrl(f.key, { contentType: type, expiresIn: f.maxLinkSeconds });
  if (signed) return new Response(null, { status: 302, headers: { Location: signed, "Cache-Control": `private, max-age=${keep}` } });
  const head = await store.head(f.key);
  if (!head) return new Response("Not found", { status: 404 });
  const { body } = await store.stream(f.key);
  return new Response(body, { headers: { "Content-Type": type, "Content-Length": String(head.size), "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
}

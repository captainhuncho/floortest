import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/api-v1";
import { PUBLIC_JSON_MAX } from "@/lib/body-limit";
import { currentDeskForChange, viewingAs } from "@/lib/auth";
import { ownedTrack } from "@/lib/desk";
import { q } from "@/lib/db";

export const runtime = "nodejs";

/** Backfills waveform/BPM for tracks whose sender's browser couldn't analyse the audio. Only fills empty fields. */
export async function POST(req: Request, ctx: RouteContext<"/api/tracks/[id]/analysis">) {
  // An admin viewing an account changes nothing in it, checked here and not only by the cookie path (Safety, 4 Nov).
  if (await viewingAs()) return NextResponse.json({ error: "Read-only while viewing an account." }, { status: 403 });
  const user = await currentDeskForChange();
  if (user instanceof Response) return user;
  if (!user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const t = await ownedTrack(user, Number((await ctx.params).id));
  if (!t) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const read = await readJsonObject(req, PUBLIC_JSON_MAX);
  if (read === "too big") return Response.json({ error: "That request is too big." }, { status: 413 });
  const body = (read ?? {}) as { peaks?: unknown; duration?: unknown; bpm?: unknown };
  const peaks =
    Array.isArray(body.peaks) && body.peaks.length <= 400 && body.peaks.every((v) => typeof v === "number" && Number.isFinite(v))
      ? JSON.stringify(body.peaks.map((v: number) => Math.min(1, Math.max(0, v))))
      : null;
  const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && v > lo && v < hi ? v : null);
  await q.run(
    "UPDATE tracks SET peaks = COALESCE(peaks, ?), duration = COALESCE(duration, ?), bpm = COALESCE(bpm, ?) WHERE id = ?",
    peaks,
    num(body.duration, 0, 10800),
    num(body.bpm, 40, 250),
    t.id,
  );
  return NextResponse.json({ ok: true });
}

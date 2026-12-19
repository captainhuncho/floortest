import { asNumber, asText } from "@/lib/clean-text";
import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/api-v1";
import { now, q } from "@/lib/db";
import { allowAll, ipFrom } from "@/lib/ratelimit";
import { pageOf } from "@/lib/page-of";

/** At most 30 timings of a few fields each: 8 KB is far above any real report. */
const TAP_SPEED_MAX = 8 * 1024;

export const runtime = "nodejs";

const clean = (s: unknown, n: number) => asText(s).replace(/[^\w\s\-.:/'’&]/g, "").slice(0, n);

/** Each kind of timing and its ceiling. CLS is stored x1000 (no unit); the rest are milliseconds. */
export const KIND_MAX: Record<string, number> = { tap: 10_000, inp: 10_000, nav: 60_000, load: 60_000, lcp: 60_000, ttfb: 60_000, cls: 10_000 };

/**
 * Anyone can send timings, so the table is bounded: 10 beacons a minute per connection, BEACONS_PER_IP_A_DAY a day per
 * connection, and site-wide at most BEACONS_A_DAY (each up to 30 rows, kept 30 days), far above real use. Over any of
 * them, beacons are dropped quietly. The per-connection share means one address can't use up the day's cap and leave
 * Admin's speed page blank for everyone else.
 */
const BEACONS_A_DAY = 2000;
export const BEACONS_PER_IP_A_DAY = 200;

export async function POST(req: Request) {
  const ip = ipFrom(req.headers);
  // All three limits in two queries (one insert, one count), not two each.
  const ok = await allowAll([
    { bucket: "tap_speed", key: ip, limit: 10, windowMs: 60_000 },
    { bucket: "tap_speed_ip_day", key: ip, limit: BEACONS_PER_IP_A_DAY, windowMs: 86_400_000 },
    { bucket: "tap_speed_all", key: "all", limit: BEACONS_A_DAY, windowMs: 86_400_000 },
  ]);
  if (!ok) return new NextResponse(null, { status: 204 });
  const read = await readJsonObject(req, TAP_SPEED_MAX);
  if (read === "too big") return Response.json({ error: "That request is too big." }, { status: 413 });
  const body = read as { device?: unknown; browser?: unknown; items?: unknown } | null;
  const items = Array.isArray(body?.items) ? body.items.slice(0, 30) : [];
  const device = ["phone", "tablet", "desktop"].includes(asText(body?.device)) ? asText(body?.device) : "";
  const browser = ["Safari", "Chrome", "Firefox", "Edge", "Other"].includes(asText(body?.browser)) ? asText(body?.browser) : "";
  const t = now();
  // Up to 30 timings per beacon, saved in one insert rather than one per row.
  const rows: unknown[][] = [];
  for (const it of items as { kind?: unknown; path?: unknown; target?: unknown; ms?: unknown }[]) {
    const kind = typeof it?.kind === "string" && Object.hasOwn(KIND_MAX, it.kind) ? it.kind : "tap";
    const ms = Math.round(asNumber(it?.ms));
    if (!Number.isFinite(ms) || ms < 0 || ms > KIND_MAX[kind] || typeof it?.path !== "string") continue;
    rows.push([t, kind, pageOf(it.path).slice(0, 120), clean(it.target, 30), ms, device, browser]);
  }
  if (rows.length)
    await q.run(`INSERT INTO tap_timings (created_at, kind, path, target, ms, device, browser) VALUES ${rows.map(() => "(?,?,?,?,?,?,?)").join(",")}`, ...rows.flat());
  return new NextResponse(null, { status: 204 });
}

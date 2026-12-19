import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/api-v1";
import { PUBLIC_JSON_MAX } from "@/lib/body-limit";
import { currentDeskForChange, currentSessionHash, viewingAs } from "@/lib/auth";
import { audit, trackLabel } from "@/lib/audit";
import { recordListen } from "@/lib/review";
import { ownedTrack } from "@/lib/desk";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * Body: { event: "play" | "beat" }. The player sends "play" when a track starts or resumes and "beat" about every 10 s
 * while it plays; the server counts the time itself (src/lib/review.ts, recordListen). No number from the browser is
 * trusted. Each request re-checks the sign-in and the person's place on the desk, so leaving the team ends the listen.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/tracks/[id]/listened">) {
  // An admin viewing an account changes nothing in it, checked here and not only by the cookie path (Safety, 4 Nov).
  if (await viewingAs()) return NextResponse.json({ error: "Read-only while viewing an account." }, { status: 403 });
  const user = await currentDeskForChange();
  if (user instanceof Response) return user;
  const session = await currentSessionHash();
  if (!user || !session) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const t = await ownedTrack(user, Number((await ctx.params).id));
  if (!t) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const read = await readJsonObject(req, PUBLIC_JSON_MAX);
  if (read === "too big") return Response.json({ error: "That request is too big." }, { status: 413 });
  const { event } = (read ?? {}) as { event?: string };
  if (event !== "play" && event !== "beat") return NextResponse.json({ error: "Bad request" }, { status: 400 });
  // Ten check-ins a minute is more than any honest player sends (one every ~10 s, plus a play on each resume).
  if (!(await allow("listen", `${user.actor_id}:${t.id}`, 20, 60_000))) return NextResponse.json({ first: false }, { status: 429 });
  const first = await recordListen(user, t, event, session);
  // Once per track: the first qualifying listen, not every replay.
  if (first) await audit(user.id, "listened", trackLabel(t), t.id);
  return NextResponse.json({ first });
}

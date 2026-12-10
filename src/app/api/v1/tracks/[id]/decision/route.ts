import { appDesk } from "@/lib/app-desk";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { asPerson, isDecision } from "@/lib/db";
import { ownedTrack } from "@/lib/desk";
import { allow } from "@/lib/ratelimit";
import { decide } from "@/lib/review";

export const runtime = "nodejs";

/** Keep or "not for me": { decision: "kept" | "passed" }. Private to the receiver, as on the web. */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/decision">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_decision", `${u.id}:${u.actor_id}`, 600, 3_600_000))) return fail("Too many changes. Try again shortly.", 429);
  const decision = (await body(req)).decision;
  if (!isDecision(decision)) return fail("Choose kept or passed.", 400);
  const t = await ownedTrack(u, Number((await ctx.params).id));
  if (!t) return fail("Not found", 404);
  // As the person, the same as the website (src/app/dashboard/actions/review.ts), so the per-person rules check it too.
  await asPerson(u.actor_id, () => decide(u, t, decision));
  return json({ ok: true });
}

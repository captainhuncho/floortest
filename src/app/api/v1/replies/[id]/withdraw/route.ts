import { appDesk, rateKey } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { withdrawHeld } from "@/lib/app-replies";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** The author withdraws their own waiting reply → { status: "withdrawn" }. Anyone else's, or one already decided: "Not found". */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/replies/[id]/withdraw">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_reply_decide", rateKey(u), 120, 3_600_000))) return fail("Too many changes. Try again shortly.", 429);
  const id = appTrackId((await ctx.params).id);
  if (!id || !(await withdrawHeld(u, id))) return fail("Not found", 404);
  return json({ status: "withdrawn" });
}

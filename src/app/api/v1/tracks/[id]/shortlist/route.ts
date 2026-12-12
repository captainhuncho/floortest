import { appDesk, rateKey } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { teamTrack } from "@/lib/app-team-track";
import { asPerson } from "@/lib/db";
import { allow } from "@/lib/ratelimit";
import { toggleShortlist } from "@/lib/team";

export const runtime = "nodejs";

/**
 * The team's shared shortlist: puts the track on it, or takes it off → { shortlisted }. The website's shortlistTrack
 * (src/app/dashboard/actions/team.ts): anyone on the team, team desks only, as the person (B8).
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/shortlist">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_shortlist", rateKey(u), 120, 3_600_000))) return fail("Too many changes. Try again shortly.", 429);
  const t = await teamTrack(u, (await ctx.params).id);
  if (!t) return fail("Not found", 404);
  const shortlisted = await asPerson(u.actor_id, () => toggleShortlist(u.actor_id, t));
  return json({ shortlisted });
}

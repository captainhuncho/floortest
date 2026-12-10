import { appDesk } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { audit, trackLabel } from "@/lib/audit";
import { ownedTrack } from "@/lib/desk";
import { canMarkPlayedOut, markableOnPrepare } from "@/lib/played-out-prompt";
import { allow } from "@/lib/ratelimit";
import { markPlayedOut } from "@/lib/review";
import { trackUse } from "@/lib/usage";

export const runtime = "nodejs";

const HOUR = 3_600_000;

/**
 * "Played out" from the app: tells the sender their kept track was played in a set. { note?: string }, at most 140
 * characters once cleaned. Same rules as Prepare's batch (markableOnPrepare): kept, and not sent for evaluation only.
 * Once per track: asking again answers the same and tells no one twice. There is no "unmark", as on the website.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/played-out">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const id = appTrackId((await ctx.params).id);
  if (!(await allow("app_played_out", `${u.id}:${u.actor_id}`, 60, HOUR))) return fail("Too many changes. Try again shortly.", 429);
  if (!canMarkPlayedOut(u)) return fail("Played out isn't available on this account.", 403);
  // Ownership first, so the answers below only ever describe the person's own track.
  const t = await ownedTrack(u, id);
  if (!t) return fail("Not found", 404);
  if (t.played_out_at) return json({ playedOut: true });
  if (t.decision !== "kept") return fail("Keep the track first.", 409);
  if (!markableOnPrepare(t)) return fail("The sender asked for this track to be evaluated only, so it can't be marked played out.", 409);
  const raw = (await body(req)).note;
  const note = typeof raw === "string" ? raw : "";
  if (await markPlayedOut(u, t, note)) {
    await trackUse(u.id, "played_out");
    await audit(u.id, "played_out", trackLabel(t), t.id);
  }
  return json({ playedOut: true });
}

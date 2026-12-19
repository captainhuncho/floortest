import { appDesk, rateKey } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { fail, json, readJsonObject, unauthorized, V1_MAX_BODY } from "@/lib/api-v1";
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
 * A body that can't be read (the connection dropped, bad JSON, too big) marks nothing and tells no one.
 * Once per track: asking again answers the same and tells no one twice. There is no "unmark", as on the website.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/played-out">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const id = appTrackId((await ctx.params).id);
  if (!(await allow("app_played_out", rateKey(u), 60, HOUR))) return fail("Too many changes. Try again shortly.", 429);
  if (!canMarkPlayedOut(u)) return fail("Played out isn't available on this account.", 403);
  // Ownership first, so the answers below only ever describe the person's own track.
  const t = await ownedTrack(u, id);
  if (!t) return fail("Not found", 404);
  if (t.played_out_at) return json({ playedOut: true });
  if (t.decision !== "kept") return fail("Keep the track first.", 409);
  if (!markableOnPrepare(t)) return fail("The sender asked for this track to be evaluated only, so it can't be marked played out.", 409);
  const b = await readJsonObject(req, V1_MAX_BODY);
  if (b === "too big") return fail("That's too much to send.", 413);
  if (!b) return fail("Bad request", 400);
  const note = typeof b.note === "string" ? b.note : "";
  if (await markPlayedOut(u, t, note)) {
    await trackUse(u.id, "played_out");
    await audit(u.id, "played_out", trackLabel(t), t.id);
  }
  return json({ playedOut: true });
}

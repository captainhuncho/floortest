import { appDesk, rateKey } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { prefsForView } from "@/lib/notify";
import { canMarkPlayedOut, playedOutPicks, playedOutPrompt } from "@/lib/played-out-prompt";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * "What did you play?" for the app, the website's pick page: kept tracks from the last 14 days not yet played out
 * ({ id, title, artist, bpm }), the titles held back because their sender asked for evaluation only, and whether this
 * week's Monday question is still open ("None this weekend" can close it). Marking stays on POST /tracks/[id]/played-out.
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_played_out_list", rateKey(u), 120, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  if (!canMarkPlayedOut(u)) return fail("Played out isn't available on this account.", 403);
  const picks = await playedOutPicks(u);
  if (!picks) return fail("Played out isn't available on this account.", 403);
  const prompt = await playedOutPrompt({ ...u, tz: (await prefsForView(u.id)).tz });
  return json({ from: picks.from, to: picks.to, tracks: picks.tracks, heldBack: picks.heldBack, promptOpen: !!prompt });
}

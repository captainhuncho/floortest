import { appDesk, rateKey } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { prefsForView } from "@/lib/notify";
import { canMarkPlayedOut, closePlayedOutPrompt, playedOutPrompt } from "@/lib/played-out-prompt";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** POST {}: "None this weekend". Closes this week's Monday question if it's open; asking again changes nothing. */
export async function POST(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_played_out", rateKey(u), 60, 3_600_000))) return fail("Too many changes. Try again shortly.", 429);
  if (!canMarkPlayedOut(u)) return fail("Played out isn't available on this account.", 403);
  const prompt = await playedOutPrompt({ ...u, tz: (await prefsForView(u.id)).tz });
  if (prompt) await closePlayedOutPrompt(u.id, prompt.key);
  return json({ promptOpen: false });
}

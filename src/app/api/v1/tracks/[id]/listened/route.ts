import { readAccessToken } from "@/lib/app-auth";
import { appDesk } from "@/lib/app-desk";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { audit, trackLabel } from "@/lib/audit";
import { ownedTrack } from "@/lib/desk";
import { allow } from "@/lib/ratelimit";
import { recordListen } from "@/lib/review";

export const runtime = "nodejs";

/**
 * Native playback check-in. The phone reports only play/resume and a beat about every ten seconds; the server derives
 * elapsed time from its own clock, caps every beat, and ties credit to the live app session. The phone never declares
 * a track listened or supplies a duration.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/listened">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const token = readAccessToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""));
  if (!token || token.userId !== u.actor_id) return unauthorized();
  const event = (await body(req)).event;
  if (event !== "play" && event !== "beat") return fail("Choose play or beat.", 400);
  const t = await ownedTrack(u, Number((await ctx.params).id));
  if (!t) return fail("Not found", 404);
  if (!(await allow("app_listen", `${u.actor_id}:${t.id}`, 20, 60_000))) return json({ first: false }, 429);
  // ownedTrack has already checked this exact track and desk under person-scoped RLS. Leave that restricted scope
  // before creating the one-time receipt because signal generation reads shared copy and writes system outbox rows.
  const first = await recordListen(u, t, event, token.session);
  if (first) await audit(u.id, "listened", trackLabel(t), t.id);
  return json({ first });
}

import { gatedTrack } from "@/lib/link-gate";
import { recordPlay } from "@/lib/share-links";
import { quarantined } from "@/lib/file-digests";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

const HOUR = 3_600_000;
/** Starts one listener may report on one link in an hour: far more than anyone plays, few enough to stop a script. */
const PLAYS_PER_HOUR = 120;

/**
 * A listener started a track from the top on a collection share link (owner, 8 Dec: every play is its own record; a
 * seek or a resume isn't a play). The page's player calls this; the same checks as the audio itself, so it stops the
 * moment the link is reset or revoked or the person is removed. Cross-site POSTs to /api are refused in src/proxy.ts.
 */
export async function POST(_req: Request, ctx: RouteContext<"/api/c/[token]/tracks/[id]/play">) {
  const { token, id } = await ctx.params;
  const g = await gatedTrack(token, Number(id));
  if (!g || (g.track.file_key && (await quarantined(g.track.file_key)))) return new Response("Not found", { status: 404 });
  const { link, session, track } = g;
  if (!(await allow("link_play", `${link.id}:${session.email}`, PLAYS_PER_HOUR, HOUR)))
    return new Response(null, { status: 429, headers: { "Retry-After": String(HOUR / 1000) } });
  await recordPlay(link.id, { email: session.email, userId: session.user_id }, track.id);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

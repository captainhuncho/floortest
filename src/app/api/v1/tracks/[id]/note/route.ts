import { appDesk, rateKey } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { audit } from "@/lib/audit";
import { asPerson, logEvent } from "@/lib/db";
import { ownedSender, ownedTrack } from "@/lib/desk";
import { isProjectCopy } from "@/lib/project-track-actions";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * A private note on a track for the desk: { body } → { ok }. The website's addNote (src/app/dashboard/actions/review.ts):
 * the track and its sender must be this desk's, and not a copy from Projects (one "Not found" otherwise), the text is trimmed to 4000, and the note
 * is written as the person (B8). Shown back as plain text, never as HTML.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/note">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_note", rateKey(u), 120, 3_600_000))) return fail("Too many notes. Try again shortly.", 429);
  const id = appTrackId((await ctx.params).id);
  const t = id ? await asPerson(u.actor_id, () => ownedTrack(u, id)) : undefined;
  const s = t ? await asPerson(u.actor_id, () => ownedSender(u, t.sender_id)) : undefined;
  // A copy added from Projects has no note box on the website (ReviewPanel), so it isn't found here either.
  if (!t || !s || (await asPerson(u.actor_id, () => isProjectCopy(u.id, t.id)))) return fail("Not found", 404);
  const raw = (await body(req)).body;
  const text = typeof raw === "string" ? raw.trim().slice(0, 4000) : "";
  if (!text) return fail("Write something first.", 400);
  await asPerson(u.actor_id, () => logEvent({ user_id: u.id, actor_id: u.actor_id, sender_id: s.id, track_id: t.id, type: "note", detail: text }));
  await audit(u.id, "noted", s.name, t.id);
  return json({ ok: true });
}

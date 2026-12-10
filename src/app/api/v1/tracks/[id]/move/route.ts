import { appDesk, rateKey } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { audit, trackLabel } from "@/lib/audit";
import { asPerson, logEvent, q } from "@/lib/db";
import { ownedTrack } from "@/lib/desk";
import { allow } from "@/lib/ratelimit";
import { ownCollection } from "@/app/dashboard/actions/common";

export const runtime = "nodejs";

/**
 * Moves a track to another callout on the desk: { collectionId } → { ok, moved }. The website's moveTrack
 * (src/app/dashboard/actions/review.ts): the track and the callout must both be this desk's (one "Not found"
 * otherwise); the move and its activity line land together, as the person (B8); already there changes nothing.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/move">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_move", rateKey(u), 300, 3_600_000))) return fail("Too many changes. Try again shortly.", 429);
  const id = appTrackId((await ctx.params).id);
  const raw = (await body(req)).collectionId;
  const to = typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
  const t = id ? await asPerson(u.actor_id, () => ownedTrack(u, id)) : undefined;
  const target = t && to ? await asPerson(u.actor_id, () => ownCollection(u.id, to)) : undefined;
  if (!t || !target) return fail("Not found", 404);
  if (t.collection_id === target.id) return json({ ok: true, moved: false });
  await asPerson(u.actor_id, () =>
    q.tx(async (db) => {
      await db.run("UPDATE tracks SET collection_id = ? WHERE id = ? AND user_id = ?", target.id, t.id, u.id);
      await logEvent({ user_id: u.id, actor_id: u.actor_id, sender_id: t.sender_id, track_id: t.id, type: "moved", detail: `to ${target.name}` }, db);
    }),
  );
  await audit(u.id, "moved", `${trackLabel(t)} to ${target.name}`, t.id);
  return json({ ok: true, moved: true });
}

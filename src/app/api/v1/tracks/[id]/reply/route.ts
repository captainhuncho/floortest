import { appDesk } from "@/lib/app-desk";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { ownedSender, ownedTrack } from "@/lib/desk";
import { sendReply } from "@/lib/prepare-actions";
import { isProjectCopy, NO_REPLY_FROM_PROJECTS } from "@/lib/project-track-actions";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * Reply to the sender of a track: { body: string } → { status, message }, exactly as the website's reply box gets it.
 * Every limit, the repeat guard and the approval hold live in sendReply. The text goes out as plain text (the designed
 * email escapes it, src/lib/email-html.ts).
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/reply">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_reply", `${u.id}:${u.actor_id}`, 30, 3_600_000))) return fail("Too many replies. Try again later.", 429);
  // Strict, like #850's appTrackId: digits only, no leading zero, at most 12; anything else ("1e3", "01") is not found.
  const raw = (await ctx.params).id;
  const id = /^[1-9]\d{0,11}$/.test(raw) ? Number(raw) : 0;
  if (!id) return fail("Not found", 404);
  const text = (await body(req)).body;
  const t = await ownedTrack(u, id);
  const s = t ? await ownedSender(u, t.sender_id) : undefined;
  if (!t || !s) return fail("Not found", 404);
  if (await isProjectCopy(u.id, t.id)) return json({ status: "refused", message: NO_REPLY_FROM_PROJECTS });
  // The app never emails a sender this desk blocked.
  if (s.blocked_at) return json({ status: "refused", message: `Not sent: you blocked ${s.name}.` });
  return json(await sendReply(u, s.id, t.id, typeof text === "string" ? text : ""));
}

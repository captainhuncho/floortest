import { appDesk, rateKey } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { allow } from "@/lib/ratelimit";
import { deleteNote } from "@/lib/team-notes";

export const runtime = "nodejs";

/**
 * Deletes a team note → { ok }. The author deletes their own while they're on the desk; the owner and A&R / Admins any
 * on their desk, including a former teammate's. Missing, another desk's, or not theirs: the same "Not found".
 */
export async function DELETE(req: Request, ctx: RouteContext<"/api/v1/notes/[id]">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_note_delete", rateKey(u), 120, 3_600_000))) return fail("Too many changes. Try again shortly.", 429);
  const id = appTrackId((await ctx.params).id);
  if (!id) return fail("Not found", 404);
  const r = await deleteNote(u, id);
  if (!r.changes) return fail("Not found", 404);
  return json({ ok: true });
}

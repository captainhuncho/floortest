import { appDesk } from "@/lib/app-desk";
import { audit, trackLabel } from "@/lib/audit";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { fileAccess } from "@/lib/file-access";
import { viewingAs } from "@/lib/auth";
import { allow } from "@/lib/ratelimit";
import { markDownloaded } from "@/lib/review";

export const runtime = "nodejs";

/**
 * The app saved the whole file on the phone: marks the track Downloaded (telling the sender, once) and logs it, as the
 * website does when its download's last byte goes out. A second call changes nothing.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/tracks/[id]/downloaded">) {
  // Ops "view as" is a cookie and never rides on a Bearer token; refused here anyway, like every route that marks Downloaded.
  if (await viewingAs()) return fail("Downloads are off while viewing an account.", 403);
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_downloaded", `${u.id}:${u.actor_id}`, 120, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  // Strict, like #850's appTrackId: digits only, no leading zero, at most 12; anything else ("1e3", "01") is not found.
  const raw = (await ctx.params).id;
  const id = /^[1-9]\d{0,11}$/.test(raw) ? Number(raw) : 0;
  if (!id) return fail("Not found", 404);
  const f = await fileAccess(u, "download", id);
  if (!f) return fail("Not found", 404);
  // shortcut: two calls racing could both log "downloaded" (the mark and the sender's email still happen once); fine for one phone.
  if (f.track.downloaded_at) return json({ ok: true });
  await markDownloaded(u, f.track);
  await audit(u.id, "downloaded", trackLabel(f.track), f.track.id);
  return json({ ok: true });
}

import { atLeast } from "@/lib/account-members";
import { appDesk } from "@/lib/app-desk";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { clearKeptTracks } from "@/lib/prepare-actions";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * Start a new batch: { confirm: true }. Kept tracks leave Prepare (they stay kept). Owner and A&R / Admin only, as the
 * website's requireRole("admin").
 */
export async function POST(req: Request) {
  const u = await appDesk(req, "admin");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_prepare_clear", `${u.id}:${u.actor_id}`, 20, 3_600_000))) return fail("Too many changes. Try again shortly.", 429);
  if (!atLeast(u.role, "admin")) return fail("Ask the owner or an A&R / Admin to start a new batch.", 403);
  if ((await body(req)).confirm !== true) return fail("Confirm to start a new batch.", 400);
  return json({ ok: true, cleared: await clearKeptTracks(u) });
}

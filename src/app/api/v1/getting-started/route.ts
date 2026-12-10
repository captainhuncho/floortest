import { appDesk } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { gettingStarted } from "@/lib/getting-started";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * The getting-started card for the app (board #122): the web card's five steps and rules (src/lib/getting-started.ts),
 * for the signed-in person's own account. `steps` is null once all five are done, once hidden, or 30 days after
 * sign-up. Each step carries only what the app shows: id, done, label, hint.
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "admin");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_getting_started", `${u.id}:${u.actor_id}`, 600, 3_600_000))) return fail("Too many tries. Try again shortly.", 429);
  const steps = await gettingStarted(u.id, u.handle);
  return json({ steps: steps?.map(({ id, done, label, hint }) => ({ id, done, label, hint })) ?? null });
}

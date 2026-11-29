import { appUserAgreed } from "@/lib/app-auth";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { noteLinkShared } from "@/lib/getting-started";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** The app copied or shared the person's link: ticks "Share your link" on their own account. Repeats keep the first time. */
export async function POST(req: Request) {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_link_shared", String(u.id), 30, 3_600_000))) return fail("Too many tries. Try again shortly.", 429);
  await noteLinkShared(u.id);
  return json({ done: true });
}

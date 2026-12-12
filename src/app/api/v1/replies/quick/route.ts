import { appDesk, rateKey } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { allow } from "@/lib/ratelimit";
import { templatesOf } from "@/lib/reply-templates";

export const runtime = "nodejs";

/** The desk's saved quick replies → { quickReplies: string[] } (at most 10). Saving and removing stay on the website. */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_replies_read", rateKey(u), 600, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  return json({ quickReplies: await templatesOf(u.id) });
}

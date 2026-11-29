import { appUserAgreed } from "@/lib/app-auth";
import { appProjects } from "@/lib/app-projects";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** Reads per person per hour: Projects loads on open and pull to refresh, never in a loop. */
const READS_PER_HOUR = 600;

/**
 * The desk's projects in the app, read only: each with its track count, total length and cover link, plus how many
 * tracks are in no project and how much of the plan's Projects allowance is used. The same rows as the website.
 */
export async function GET(req: Request) {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_projects", String(u.id), READS_PER_HOUR, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  return json(await appProjects(u));
}

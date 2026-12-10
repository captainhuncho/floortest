import { atLeast } from "@/lib/account-members";
import { appDesk } from "@/lib/app-desk";
import { appProjects } from "@/lib/app-projects";
import { fail, json, readJsonObject, unauthorized, V1_MAX_BODY } from "@/lib/api-v1";
import { IntakeError } from "@/lib/intake";
import { createFolder, MAX_FOLDERS } from "@/lib/library";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** Reads per person per hour: Projects loads on open and pull to refresh, never in a loop. */
const READS_PER_HOUR = 600;
/** New projects per person per hour. The website has no limit; the app's API does. */
const CREATES_PER_HOUR = 30;
const HOUR = 3_600_000;
/** Making projects is the website's owner-and-admin action (createProject); the website hides the button for others. */
const PROJECTS_DENIED = "Making projects is for the owner or an A&R / Admin.";

/**
 * The desk's projects in the app, read only: each with its track count, total length and cover link, plus how many
 * tracks are in no project and how much of the plan's Projects allowance is used. The same rows as the website.
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_projects", `${u.id}:${u.actor_id}`, READS_PER_HOUR, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  const list = await appProjects(u);
  // canCreate as the website decides it: the role, and the fixed cap on projects (not the plan's track allowance).
  return json({ ...list, canCreate: atLeast(u.role, "admin") && list.projects.length < MAX_FOLDERS, maxProjects: MAX_FOLDERS });
}

/**
 * POST { name }: a new, empty project on the session's desk, as the website's createProject makes it. Only `name` is
 * read; blank or missing gets the next "FloorTest Project NN" (owner, 6 Dec).
 */
export async function POST(req: Request) {
  const u = await appDesk(req, "admin");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!atLeast(u.role, "admin")) return fail(PROJECTS_DENIED, 403);
  if (!(await allow("app_project_create", `${u.id}:${u.actor_id}`, CREATES_PER_HOUR, HOUR))) {
    const r = fail("Too many requests. Try again shortly.", 429, { retryAfter: 3600 });
    r.headers.set("Retry-After", "3600");
    return r;
  }
  const b = await readJsonObject(req, V1_MAX_BODY);
  if (b === "too big") return fail("That's too much to send.", 413);
  // No name, or a blank one, gets the next default name; a body that isn't an object, or a name that isn't text, is refused.
  if (!b || (b.name !== undefined && typeof b.name !== "string")) return fail("Give the project a name.", 400);
  try {
    const id = await createFolder(u, typeof b.name === "string" ? b.name : "", { nameIfBlank: true });
    const project = (await appProjects(u)).projects.find((p) => p.id === id);
    // Deleted by a teammate between the save and this read: it was made, but there's nothing left to show.
    if (!project) return fail("That project isn't there any more.", 404);
    return json({ project }, 201);
  } catch (e) {
    // The website's own words: "You can have up to 100 projects." (409).
    if (e instanceof IntakeError) return fail(e.message, e.status);
    throw e;
  }
}

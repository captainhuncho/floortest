import { appProjects } from "@/lib/app-projects";
import { projectWriter } from "@/lib/app-project-writes";
import { fail, json, readJsonObject, V1_MAX_BODY } from "@/lib/api-v1";
import { createDeskFolder } from "@/lib/desk-folders";
import { IntakeError } from "@/lib/intake";

export const runtime = "nodejs";

/**
 * POST { name }: a new folder for projects on the session's desk, as the website's createFolder("project") makes it
 * (name trimmed, spaces collapsed, cut to 60). Owner and A&R / Admin only. Answers the folder as the list shows it.
 */
export async function POST(req: Request) {
  const u = await projectWriter(req);
  if (u instanceof Response) return u;
  const b = await readJsonObject(req, V1_MAX_BODY);
  if (b === "too big") return fail("That's too much to send.", 413);
  try {
    const id = await createDeskFolder(u, "project", b && typeof b.name === "string" ? b.name : "");
    const folder = (await appProjects(u)).folders.find((f) => f.id === id);
    if (!folder) return fail("That folder isn't there any more.", 404);
    return json({ folder }, 201);
  } catch (e) {
    // The website's own words: "Give the folder a name." (400).
    if (e instanceof IntakeError) return fail(e.message, e.status);
    throw e;
  }
}

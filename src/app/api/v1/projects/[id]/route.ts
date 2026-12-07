import { appProjects } from "@/lib/app-projects";
import { bodyId, projectWriter } from "@/lib/app-project-writes";
import { appTrackId } from "@/lib/app-track-id";
import { fail, json, readJsonObject, V1_MAX_BODY } from "@/lib/api-v1";
import { asPerson, q } from "@/lib/db";
import { fileInFolder } from "@/lib/desk-folders";
import { IntakeError } from "@/lib/intake";
import { folderName, renameFolder } from "@/lib/library";

export const runtime = "nodejs";

const GONE = "That project isn't there any more.";
const FOLDER_GONE = "That folder isn't there any more.";

/**
 * PATCH { name } and/or { folderId }: rename a project (the website's 1–60 rule) and/or file it in one of the desk's
 * project folders (null takes it out). Owner and A&R / Admin only, as on the website. Everything is checked before
 * anything changes. Answers the project as the list shows it.
 */
export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/projects/[id]">) {
  const u = await projectWriter(req);
  if (u instanceof Response) return u;
  const id = appTrackId((await ctx.params).id);
  const b = await readJsonObject(req, V1_MAX_BODY);
  if (b === "too big") return fail("That's too much to send.", 413);
  const hasName = !!b && "name" in b;
  const hasFolder = !!b && "folderId" in b;
  if (!b || (!hasName && !hasFolder)) return fail("Send a name or a folderId.", 400);
  let name: string | null = null;
  if (hasName) {
    if (typeof b.name !== "string") return fail("Give the project a name.", 400);
    try {
      name = folderName(b.name);
    } catch (e) {
      if (e instanceof IntakeError) return fail(e.message, e.status);
      throw e;
    }
  }
  const folderId = hasFolder ? (b.folderId === null ? null : bodyId(b.folderId)) : undefined;
  if (hasFolder && folderId === null && b.folderId !== null) return fail(FOLDER_GONE, 404);
  const own = id ? await asPerson(u.actor_id, () => q.get("SELECT 1 FROM library_folders WHERE id = ? AND user_id = ?", id, u.id)) : undefined;
  if (!id || !own) return fail(GONE, 404);
  // The move first: it is the step that can still be refused (a folder that isn't this desk's project folder).
  if (folderId !== undefined && !(await fileInFolder(u, "project", id, folderId))) return fail(FOLDER_GONE, 404);
  if (name !== null && !(await renameFolder(u, id, name))) return fail(GONE, 404);
  const project = (await appProjects(u)).projects.find((p) => p.id === id);
  return project ? json({ project }) : fail(GONE, 404);
}

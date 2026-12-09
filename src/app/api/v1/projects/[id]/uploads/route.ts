import { appUserAgreed } from "@/lib/app-auth";
import { unauthorized } from "@/lib/api-v1";
import { appUploadStart } from "@/lib/app-project-upload";

export const runtime = "nodejs";

/**
 * Adding music to a project from the app, step 1 (board #442): { fileName, size, type?, title?, artist?, genre? }.
 * {id} is the project's id, or "none" for no project. Returns { uploadId, target: { url, method, headers } }: PUT the
 * file to target.url with target.headers (the link lasts 15 minutes and fits only that size and type), then call
 * …/uploads/complete. Same rules as the website's upload; a project that is gone or not yours is "Not found".
 * Owner on their own desk only (src/lib/app-project-upload.ts).
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/projects/[id]/uploads">) {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  return appUploadStart(u, req, (await ctx.params).id);
}

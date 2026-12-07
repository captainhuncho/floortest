import { appUserAgreed } from "@/lib/app-auth";
import { fail, json, readJsonObject } from "@/lib/api-v1";
import { linkFail, linkOwnerFor, linksOff } from "@/lib/music-link-owner";
import { CREATE_BODY_MAX, createLink, listLinks } from "@/lib/music-links";

export const runtime = "nodejs";

/** The account holder's Projects links, newest first. */
export async function GET(req: Request) {
  const off = await linksOff();
  if (off) return off;
  const u = await linkOwnerFor(await appUserAgreed(req));
  if (u instanceof Response) return u;
  return json({ links: await listLinks(u) });
}

/** POST { kind, itemId, days?, fromName?, message?, allowDownload? }: a new link, its address shown this once. */
export async function POST(req: Request) {
  const off = await linksOff();
  if (off) return off;
  const u = await linkOwnerFor(await appUserAgreed(req));
  if (u instanceof Response) return u;
  const b = await readJsonObject(req, CREATE_BODY_MAX);
  if (b === "too big") return fail("That's too much to send.", 413);
  if (!b) return fail("Choose a track, project or folder to send.", 400);
  try {
    return json({ link: await createLink(u, b) }, 201);
  } catch (e) {
    return linkFail(e);
  }
}

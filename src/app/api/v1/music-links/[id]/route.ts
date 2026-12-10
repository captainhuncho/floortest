import { appDesk } from "@/lib/app-desk";
import { fail, json, readJsonObject, V1_MAX_BODY } from "@/lib/api-v1";
import { linkFail, linkOwnerFor, linksOff } from "@/lib/music-link-owner";
import { cancelLink, updateLink } from "@/lib/music-links";

export const runtime = "nodejs";

/** PATCH { days?, fromName? }: the link works that many days from now, and/or shows a new From name (empty clears it). Refused for a cancelled link. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/music-links/[id]">) {
  const off = await linksOff();
  if (off) return off;
  const u = await linkOwnerFor(await appDesk(req, "owner"));
  if (u instanceof Response) return u;
  const b = await readJsonObject(req, V1_MAX_BODY);
  if (b === "too big") return fail("That's too much to send.", 413);
  try {
    return json(await updateLink(u, Number((await ctx.params).id), b));
  } catch (e) {
    return linkFail(e);
  }
}

/** DELETE: cancels the link now. It can't be turned back on. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/v1/music-links/[id]">) {
  const off = await linksOff();
  if (off) return off;
  const u = await linkOwnerFor(await appDesk(req, "owner"));
  if (u instanceof Response) return u;
  try {
    return json(await cancelLink(u, Number((await ctx.params).id)));
  } catch (e) {
    return linkFail(e);
  }
}

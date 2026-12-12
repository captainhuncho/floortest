import { appDesk } from "@/lib/app-desk";
import { body, unauthorized } from "@/lib/api-v1";
import { changeMember, removeMember } from "@/lib/app-team-settings";

export const runtime = "nodejs";

/** Change one thing about a teammate: { role } (raising to A&R / Admin also takes { password, code }) or { runsCallouts }. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/team/members/[id]">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  return changeMember(u, (await ctx.params).id, await body(req));
}

/** Remove a teammate ({ password, code }) or, with your own id, leave the desk → { ok: true, left }. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/v1/team/members/[id]">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  return removeMember(u, (await ctx.params).id, await body(req));
}

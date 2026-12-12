import { appDesk } from "@/lib/app-desk";
import { unauthorized } from "@/lib/api-v1";
import { cancelInvite } from "@/lib/app-team-settings";

export const runtime = "nodejs";

/** Cancel a waiting invite → { ok: true }; the link in its email stops working. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/v1/team/invites/[id]">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  return cancelInvite(u, (await ctx.params).id);
}

import { appDesk } from "@/lib/app-desk";
import { unauthorized } from "@/lib/api-v1";
import { decide } from "../decide";

export const runtime = "nodejs";

/** An approver turns down a waiting reply → { status: "rejected" }. The author then sees "Turned down by {name}". */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/replies/[id]/turn-down">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  return decide(u, (await ctx.params).id, false);
}

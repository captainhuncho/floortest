import { appDesk } from "@/lib/app-desk";
import { unauthorized } from "@/lib/api-v1";
import { decide } from "../decide";

export const runtime = "nodejs";

/** An approver emails a waiting reply exactly as written → { status: "sent" | "refused", message }. */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/replies/[id]/send">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  return decide(u, (await ctx.params).id, true);
}

import { appDesk } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { canBlock, pickId } from "@/lib/app-contacts";
import { audit } from "@/lib/audit";
import { ownedSender } from "@/lib/desk";
import { setBlocked } from "@/lib/review";
import { NOT_FOR_ROLE } from "@/lib/app-desk";

export const runtime = "nodejs";

/**
 * Block (POST) or unblock (DELETE) a contact (board #560), as the website's blockSender: the owner and A&R / Admins
 * only. The desk is checked first, so another desk's contact or an unknown id is the same 404 for everyone; only a
 * contact on this desk tells a Member it isn't theirs to do. The sender is never told; the account log records it.
 */
async function change(req: Request, ctx: RouteContext<"/api/v1/contacts/[id]/block">, blocked: boolean) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const id = pickId((await ctx.params).id);
  const s = id ? await ownedSender(u, id) : undefined;
  if (!s) return fail("Not found", 404);
  if (!canBlock(u)) return fail(NOT_FOR_ROLE, 403);
  if ((s.blocked_at !== null) !== blocked) {
    await setBlocked(u, s, blocked);
    await audit(u.id, blocked ? "blocked" : "unblocked", s.name);
  }
  return json({ blocked });
}

export const POST = (req: Request, ctx: RouteContext<"/api/v1/contacts/[id]/block">) => change(req, ctx, true);
export const DELETE = (req: Request, ctx: RouteContext<"/api/v1/contacts/[id]/block">) => change(req, ctx, false);

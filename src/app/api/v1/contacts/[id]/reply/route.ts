import { appDesk, rateKey } from "@/lib/app-desk";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { pickId } from "@/lib/app-contacts";
import { ownedSender } from "@/lib/desk";
import { sendReply } from "@/lib/prepare-actions";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * Reply to a contact from their page, with no track (board #560): { body } → { status, message }. Every limit, the
 * repeat guard (a double tap sends once) and the approval hold live in sendReply, as on the website. Plain text.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/contacts/[id]/reply">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const id = pickId((await ctx.params).id);
  const s = id ? await ownedSender(u, id) : undefined;
  if (!s) return fail("Not found", 404);
  const raw = (await body(req)).body;
  const text = typeof raw === "string" ? raw : "";
  // Only a real reply spends the hourly allowance: an empty one or one to a blocked contact is refused first.
  if (!text.trim()) return json({ status: "refused", message: "Write a message first." });
  if (s.blocked_at) return json({ status: "refused", message: `Not sent: you blocked ${s.name}.` });
  if (!(await allow("app_reply", rateKey(u), 30, 3_600_000))) return fail("Too many replies. Try again later.", 429);
  const r = await sendReply(u, s.id, null, text);
  // The app's word for a reply waiting on the approver (Design, 13 Dec); sent, repeat and refused keep theirs.
  return json({ status: r.status === "held" ? "awaiting_approval" : r.status, message: r.message });
}

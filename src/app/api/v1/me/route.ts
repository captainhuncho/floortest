import { appUserAgreed } from "@/lib/app-auth";
import { json, unauthorized } from "@/lib/api-v1";
import { capacity } from "@/lib/desk";
import { canSendMusic } from "@/lib/app-send";
import { planOf } from "@/lib/plan-store";

export const runtime = "nodejs";

/** Who's signed in, their link, plan (id and display name), when they joined (ms), how full their desk is, and whether they can send music. */
export async function GET(req: Request) {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const [cap, plan] = await Promise.all([capacity(u), planOf(u.plan)]);
  return json({ id: u.id, name: u.name, firstName: u.first_name, email: u.email, handle: u.handle, plan: u.plan, planName: plan.name, used: cap.used, limit: cap.limit, full: cap.full, joinedAt: u.created_at, sendMusic: await canSendMusic(u) });
}

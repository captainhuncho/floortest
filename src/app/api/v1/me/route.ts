import { appDesk, appPerson } from "@/lib/app-desk";
import { json, unauthorized } from "@/lib/api-v1";
import { capacity } from "@/lib/desk";
import { canSendMusic } from "@/lib/app-send";
import { planOf } from "@/lib/plan-store";
import { teamsOn } from "@/lib/account-members";

export const runtime = "nodejs";

/**
 * Who's signed in, their link, plan (id and display name), when they joined (ms), how full their desk is, and whether
 * they can send music: always the person's own. On a team desk, `desk` adds that desk's name and first name (empty when
 * it has none), link, the person's role there, its plan name and how full it is, and nothing else about its owner (no
 * email, billing or security). `teams` says
 * whether teams are on for the person's own account, so the app shows or hides the Team row (board #534).
 */
export async function GET(req: Request) {
  const u = await appPerson(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const d = await appDesk(req, "member");
  if (d instanceof Response) return d;
  if (!d) return unauthorized();
  const [cap, plan] = await Promise.all([capacity(u), planOf(u.plan)]);
  const me = { id: u.id, name: u.name, firstName: u.first_name, email: u.email, handle: u.handle, plan: u.plan, planName: plan.name, used: cap.used, limit: cap.limit, full: cap.full, joinedAt: u.created_at, sendMusic: await canSendMusic(u), teams: await teamsOn(u.id) };
  if (d.id === u.id) return json(me);
  const [deskCap, deskPlan] = await Promise.all([capacity(d), planOf(d.plan)]);
  return json({ ...me, desk: { id: d.id, name: d.name, firstName: d.first_name, handle: d.handle, role: d.role, planName: deskPlan.name, used: deskCap.used, limit: deskCap.limit, full: deskCap.full } });
}

import { appPerson } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { teamsFor } from "@/lib/account-members";
import { allow } from "@/lib/ratelimit";
import { resolveDesk } from "@/lib/team-desk";

export const runtime = "nodejs";

type Desk = { id: number; name: string; role: "owner" | "admin" | "member" };

/**
 * The desks the person can switch to, for the app's desk switcher: their own desk first, then their team desks by name
 * (then id, as names can repeat) → { desks: [{ id, name, role }] }. The website's switcher list (teamsFor), with each
 * team desk checked by resolveDesk, the very rule appDesk uses on every desk route, so the list never shows a desk the
 * routes refuse or hides one they accept. `role` is the role that counts right now (an A&R / Admin without two-step
 * works as a Member), worked out on every call. A person route: the desk header is ignored. Names only: no email,
 * handle, plan or seats.
 */
export async function GET(req: Request) {
  const person = await appPerson(req);
  if (person instanceof Response) return person;
  if (!person) return unauthorized();
  if (!(await allow("app_desks", String(person.id), 120, 3_600_000))) return fail("Too many tries. Try again shortly.", 429);
  const teams: Desk[] = [];
  for (const t of await teamsFor(person.id)) {
    const { user, stale } = await resolveDesk(person, t.id);
    // "owner" can't happen here (resolveDesk answers that only for the person's own desk); kept so the list can't
    // show a second owner entry if that ever changes.
    if (stale || user.role === "owner") continue;
    teams.push({ id: user.id, name: user.name, role: user.role });
  }
  teams.sort((a, b) => a.name.localeCompare(b.name, "en") || a.id - b.id);
  const own: Desk = { id: person.id, name: person.name, role: "owner" };
  return json({ desks: [own, ...teams] });
}

import "server-only";
import { atLeast, type TeamRole } from "./account-members";
import { appUserAgreed } from "./app-auth";
import { fail } from "./api-v1";
import { audit } from "./audit";
import { now, q, type User } from "./db";
import { allow } from "./ratelimit";
import { resolveDesk } from "./team-desk";

/** The header the app sends on every request with the desk it is working on (an account id). Absent: its own desk. */
export const DESK_HEADER = "x-floortest-desk";
/** A desk the person can't open any more (or never could): one answer, whatever the reason. Draft words. */
export const DESK_GONE = "You're no longer on that desk.";
export const NOT_FOR_ROLE = "Only the owner or an A&R / Admin can do that.";
const HOUR = 3_600_000;
const DAY = 86_400_000;

/**
 * The signed-in person, for routes about the person themselves (sign-in, security, Terms, their own profile and mail,
 * sending as themselves). The desk header is ignored, so these always act on the person, never on a team.
 */
export async function appPerson(req: Request): Promise<User | null | Response> {
  return appUserAgreed(req);
}

/**
 * The rate-limit key for a desk route: the account alone on the person's own desk (unchanged from before teams), the
 * desk and the person on a team desk, so one teammate can't use up another's limit.
 */
export const rateKey = (u: Pick<User, "id" | "actor_id">): string => (u.actor_id === u.id ? String(u.id) : `${u.id}:${u.actor_id}`);

/** The desk id the request names, or null for the person's own desk; "bad" when it isn't a plain account id. */
function namedDesk(req: Request): number | null | "bad" {
  const raw = req.headers.get(DESK_HEADER);
  if (raw === null) return null;
  return /^[1-9]\d{0,11}$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : "bad";
}

/**
 * The desk a request works on, checked fresh every time with the website's own rules (resolveDesk): the person's own
 * desk, or a team's account with them as `actor_id` and their `role` there. A named desk they can't open (removed,
 * seat paused, teams off, suspended, or never theirs) is refused with one answer and never falls back to their own
 * desk, so nothing meant for a team lands elsewhere. `min` is the least role the route allows.
 */
export async function appDesk(req: Request, min: TeamRole): Promise<User | null | Response> {
  const person = await appUserAgreed(req);
  if (!person || person instanceof Response) return person;
  const named = namedDesk(req);
  if (named === "bad") return fail("Check the desk.", 400);
  let desk: User = person;
  if (named !== null && named !== person.id) {
    const { user, stale } = await resolveDesk(person, named);
    if (stale) {
      if (!(await allow("app_desk_gone", String(person.id), 60, HOUR))) return fail("Too many tries. Try again shortly.", 429);
      return fail(DESK_GONE, 409, { deskGone: true });
    }
    desk = user;
    await noteTeamWork(person.id, desk);
    await rememberDesk(desk.id, person.id);
  }
  if (!atLeast(desk.role, min)) return fail(NOT_FOR_ROLE, 403);
  return desk;
}

/** Once a day per team desk, the person's own account log says they worked on it from the app (no track or contact). */
async function noteTeamWork(personId: number, desk: User) {
  const since = now() - DAY;
  const seen = await q.get("SELECT 1 FROM account_log WHERE user_id = ? AND action = 'app_team_desk' AND detail = ? AND created_at > ?", personId, String(desk.id), since);
  if (!seen) await audit(personId, "app_team_desk", String(desk.id));
}

// The team desk appDesk resolved for this request, keyed on the request's own header store (one per request), so an
// audit line names the person only when appDesk itself checked that desk for them in this same request.
const resolvedDesks = new WeakMap<object, { deskId: number; personId: number }>();

async function requestKey(): Promise<object | null> {
  try {
    const { headers } = await import("next/headers");
    return await headers();
  } catch {
    return null; // Outside a request (cron, scripts): nothing to remember.
  }
}

async function rememberDesk(deskId: number, personId: number) {
  const key = await requestKey();
  if (key) resolvedDesks.set(key, { deskId, personId });
}

/** For audit lines on a team desk written from the app: the person appDesk resolved on that desk in this request. */
export async function appActorOn(deskId: number): Promise<number | null> {
  const key = await requestKey();
  const r = key ? resolvedDesks.get(key) : undefined;
  return r && r.deskId === deskId ? r.personId : null;
}

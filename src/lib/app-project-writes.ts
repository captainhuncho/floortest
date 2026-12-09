import "server-only";
import { atLeast } from "./account-members";
import { appUserAgreed } from "./app-auth";
import { tooManyCalloutChanges } from "./app-callouts";
import { fail, unauthorized } from "./api-v1";
import { allow } from "./ratelimit";
import type { User } from "./db";

/** Organising projects (folders, renames, moves) is the website's owner-and-admin action (src/app/dashboard/actions/folders.ts). */
export const ORGANISE_DENIED = "Ask an A&R / Admin to organise projects.";
/** Changes per person per minute. The website has no limit; the app's API does. */
export const PROJECT_WRITES_PER_MINUTE = 30;

/** The signed-in owner or A&R / Admin, inside the change limit; otherwise the answer to send. */
export async function projectWriter(req: Request): Promise<User | Response> {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!atLeast(u.role, "admin")) return fail(ORGANISE_DENIED, 403);
  if (!(await allow("app_project_write", String(u.actor_id), PROJECT_WRITES_PER_MINUTE, 60_000))) return tooManyCalloutChanges();
  return u;
}

/** A folder or project id from a JSON body: a whole number in the database's range, else null. */
export const bodyId = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 2 ** 31 - 1 ? v : null);

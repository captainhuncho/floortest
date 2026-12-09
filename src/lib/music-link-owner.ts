import "server-only";
import { fail, unauthorized } from "./api-v1";
import { currentUser, viewingAs } from "./auth";
import type { User } from "./db";
import { LinkError, linkOwner } from "./music-links";
import { switchOn } from "./switches";

/**
 * Who may make and manage Projects links: the account holder on their own desk, from the app (Bearer) or the website
 * (session). Teammates and staff viewing a desk are refused, whatever their role. Each route calls `linksOff()` first,
 * then passes `await appUserAgreed(req)` in here, so the Terms check stays visible in the route.
 */
export async function linksOff(): Promise<Response | null> {
  return (await switchOn("music_links")) ? null : fail("Not found", 404);
}

export async function linkOwnerFor(app: User | null | Response): Promise<User | Response> {
  if (app instanceof Response) return app;
  if (!app && (await viewingAs())) return fail("Only the account holder can send links.", 403);
  const u = app ?? (await currentUser());
  if (!u) return unauthorized();
  return linkOwner(u) ?? fail("Only the account holder can send links.", 403);
}

export const linkFail = (e: unknown) => {
  if (e instanceof LinkError) return fail(e.message, e.status);
  throw e;
};

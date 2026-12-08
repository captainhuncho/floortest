import { appUserAgreed } from "@/lib/app-auth";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { markBell, notificationsFor } from "@/lib/notifications";
import { allow } from "@/lib/ratelimit";
import { localPath } from "@/lib/safe-links";

export const runtime = "nodejs";

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** The list runs several queries and the app may poll it: about 600 reads an hour per person, like the other v1 reads. */
const READ_LIMIT = 600;
/** Marking seen or cleared is a write on the caller's own row: about 60 a minute per person. */
const MARK_LIMIT = 60;
/** Where a row goes when its link would leave the site (an announcement or shared link with a bad href). */
const SAFE_HREF = "/dashboard/review";

function tooMany(windowMs: number) {
  const res = fail("Too many requests. Try again shortly.", 429, { retryAfter: windowMs / 1000 });
  res.headers.set("Retry-After", String(windowMs / 1000));
  return res;
}

/**
 * The app's Notifications screen (owner, 8 Dec: "connect the in-app notification system"): the same list as the
 * website bell, by notificationsFor(), for this person on this desk. Only the Notice fields leave the server, and each
 * href is a path on FloorTest itself, so the app never opens another site.
 */
export async function GET(req: Request) {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_notices_read", String(u.actor_id), READ_LIMIT, HOUR))) return tooMany(HOUR);
  const { items, unread } = await notificationsFor(u);
  return json({
    unread,
    items: items.map(({ id, title, detail, href, at, unread, tone }) => ({ id, title, detail, href: localPath(href) ?? SAFE_HREF, at, unread, tone })),
  });
}

/** Opening the screen marks everything seen; { clear: true } also empties the list. Live alerts stay while they're true. */
export async function POST(req: Request) {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_notices_mark", String(u.actor_id), MARK_LIMIT, MINUTE))) return tooMany(MINUTE);
  const { clear } = await body(req);
  await markBell(u, clear === true);
  return json({ ok: true });
}

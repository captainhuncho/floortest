import { appDesk } from "@/lib/app-desk";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { parseCursor } from "@/lib/bell-cursor";
import { BELL_PAGE_MAX, markBell, notificationsFor } from "@/lib/notifications";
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

/** A page parameter: absent is undefined, otherwise a whole number from 0 to `max`, or null when it isn't one. */
function whole(raw: string | null, max: number) {
  if (raw === null) return undefined;
  if (!/^\d{1,16}$/.test(raw)) return null;
  const n = Number(raw);
  return n <= max ? n : null;
}

function tooMany(windowMs: number) {
  const res = fail("Too many requests. Try again shortly.", 429, { retryAfter: windowMs / 1000 });
  res.headers.set("Retry-After", String(windowMs / 1000));
  return res;
}

/**
 * The app's Notifications screen (owner, 8 Dec: "connect the in-app notification system"): the same list as the
 * website bell, by notificationsFor(), for this person on this desk. Only the Notice fields leave the server, and each
 * href is a path on FloorTest itself, so the app never opens another site.
 *
 * The full history, a page at a time: ?limit= (1–100, default 50) and ?before= (the `next` of the previous page, an
 * opaque "time.source.id" cursor). `next` is null on the last page. Live alerts come only on the first page.
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_notices_read", `${u.id}:${u.actor_id}`, READ_LIMIT, HOUR))) return tooMany(HOUR);
  const params = new URL(req.url).searchParams;
  const before = parseCursor(params.get("before"));
  const limit = whole(params.get("limit"), BELL_PAGE_MAX);
  if (before === undefined || limit === null || limit === 0) return fail("Check the page and try again.", 400);
  const { items, unread, next } = await notificationsFor(u, { before, limit });
  return json({
    unread,
    next,
    items: items.map(({ id, title, detail, href, at, unread, tone }) => ({ id, title, detail, href: localPath(href) ?? SAFE_HREF, at, unread, tone })),
  });
}

/** Opening the screen marks everything read. Notifications never clear (owner, 8 Dec), so a `clear` field changes nothing. */
export async function POST(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_notices_mark", `${u.id}:${u.actor_id}`, MARK_LIMIT, MINUTE))) return tooMany(MINUTE);
  await body(req);
  await markBell(u);
  return json({ ok: true });
}

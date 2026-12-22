import "server-only";
import { activeCollection, capacity, isClosed, isPaused } from "./desk";
import { now, q, type User } from "./db";
import { linkNoticesFor, sharedLinksFor, sharingOn } from "./share-links";
import { atLeast, canApprove, teamsOn } from "./account-members";
import { cursorText, isOlder, olderSql, parseCursor, type BellCursor } from "./bell-cursor";
import { musicLinkPlaysFor } from "./music-links";
import { choicesFor, type NoticeKind } from "./notification-prefs";

export type Notice = { id: string; title: string; detail: string; href: string; at: number; unread: boolean; tone: "info" | "alert" };

const DAY = 86_400_000;
/** One bell row's source: a "submitted" or "expired" event, with the send its track came in (batch or folder). */
export type BellEvent = { id: number; type: string; track_id: number; created_at: number; title: string; sender: string; collection: string | null; send: string | null };

/**
 * The bell's track rows. Tracks that came in one send (owner, 29 Oct: "send them as one") make one row listing them;
 * a track sent on its own, and every auto-deletion, keeps its own row.
 */
export function bellRows(events: BellEvent[], seen: number): Notice[] {
  const sends = new Map<string, BellEvent[]>();
  for (const e of events) if (e.type === "submitted" && e.send) sends.set(e.send, [...(sends.get(e.send) ?? []), e]);
  const rows: Notice[] = [];
  const done = new Set<string>();
  for (const e of events) {
    const group = e.type === "submitted" && e.send ? sends.get(e.send)! : [e];
    if (group.length > 1) {
      if (done.has(e.send!)) continue;
      done.add(e.send!);
      // Oldest first, as they were sent; the row sits at the newest one's time.
      const list = [...group].sort((a, b) => a.created_at - b.created_at || a.id - b.id);
      const last = list[list.length - 1];
      rows.push({
        id: `e${list[0].id}`,
        title: `${list.length} new tracks from ${last.sender}`,
        detail: `${list.map((x) => x.title).join(", ")}${last.collection ? ` · ${last.collection}` : ""}`,
        href: `/dashboard/review?view=queue&s=all&t=${list[0].track_id}`,
        at: last.created_at,
        unread: last.created_at > seen,
        tone: "info",
      });
      continue;
    }
    rows.push({
      id: `e${e.id}`,
      title: e.type === "submitted" ? `New track: ${e.title}` : `Auto-deleted: ${e.title}`,
      detail: e.type === "submitted" ? `from ${e.sender}${e.collection ? ` · ${e.collection}` : ""}` : "Not kept within the retention period",
      href: e.type === "submitted" ? `/dashboard/review?view=queue&s=all&t=${e.track_id}` : "/dashboard/activity?f=intake",
      at: e.created_at,
      unread: e.created_at > seen,
      tone: "info",
    });
  }
  return rows;
}

const shortDate = (ts: number, tz: string) => new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: tz });

/** Rows per page of the bell's history, and the most a caller may ask for. */
export const BELL_PAGE = 50;
export const BELL_PAGE_MAX = 100;
/** How many further pages the bell reads when the kinds a person turned off empty a whole page. */
const BELL_FILL_PAGES = 5;

/** One row of history before it's shown: its place in the bell's order (bell-cursor.ts), and the row or the event. */
type Entry = { at: number; ns: string; id: number; kind: NoticeKind; notice?: Notice; event?: BellEvent };
/** Which choice in notification_prefs a share-link event falls under. */
const LINK_KIND: Record<string, NoticeKind> = { verified: "opens", listened: "plays", downloaded: "downloads", requests_paused: "security", probed: "security" };
const byBellOrder = (a: Entry, b: Entry) => b.at - a.at || (a.ns < b.ns ? 1 : a.ns > b.ns ? -1 : 0) || b.id - a.id;

/**
 * The bell: the full history, newest first, one page at a time (owner, 8 Dec: keep full history), plus live alerts
 * about the link on the first page. `before` is the `next` of the previous page: a cursor of time, source and id, so
 * paging never skips or repeats a row (bell-cursor.ts). Each source gives up to limit + 1 rows after the cursor; the
 * newest `limit` of all of them make the page, and an extra row means there is a next one. History lasts as long as
 * its records are kept (share links: LINK_KEEP_DAYS).
 */
export async function notificationsFor(user: User, page: { before?: BellCursor | null; limit?: number; fill?: boolean } = {}) {
  const row = await bellState(user);
  const seen = row?.s ?? 0;
  const cursor = page.before ?? null;
  const first = cursor === null;
  const limit = Math.min(Math.max(1, Math.floor(page.limit ?? BELL_PAGE)), BELL_PAGE_MAX);
  const take = limit + 1;
  const [eOlder, eArgs] = olderSql(cursor, "e", "e.created_at", "e.id");
  const events = await q.all<BellEvent>(
    // A copy added from Projects (board #406) reads "from your projects", never the owner's name.
    `SELECT e.id, e.type, e.track_id, e.created_at, t.title, CASE WHEN t.project_track_id IS NOT NULL THEN 'your projects' ELSE s.name END AS sender, c.name AS collection,
       COALESCE('r:' || t.release_id, 'b:' || t.batch_id) AS send
     FROM events e JOIN senders s ON s.id = e.sender_id AND s.user_id = e.user_id LEFT JOIN tracks t ON t.id = e.track_id AND t.user_id = e.user_id
     LEFT JOIN collections c ON c.id = t.collection_id AND c.user_id = e.user_id
     WHERE e.user_id = ? AND ${eOlder} AND e.type IN ('submitted', 'expired') ORDER BY e.created_at DESC, e.id DESC LIMIT ?`,
    user.id,
    ...eArgs,
    take,
  );

  // The nightly job moved the link off a closed collection: say where it goes now.
  const [mOlder, mArgs] = olderSql(cursor, "m", "created_at", "id");
  const moves = await q.all<{ id: number; detail: string; created_at: number }>(
    `SELECT id, detail, created_at FROM account_log WHERE user_id = ? AND action = 'link_rerouted' AND ${mOlder} ORDER BY created_at DESC, id DESC LIMIT ?`,
    user.id,
    ...mArgs,
    take,
  );
  const [aOlder, aArgs] = olderSql(cursor, "a", "a.created_at", "a.id");
  const news = await q.all<{ id: number; title: string; body: string; href: string; created_at: number }>(
    `SELECT a.id, a.title, a.body, a.href, a.created_at FROM announcements a JOIN announcement_recipients r ON r.announcement_id = a.id AND r.user_id = ? WHERE ${aOlder} ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    user.id,
    ...aArgs,
    take,
  );
  const entries: Entry[] = news.map((n) => ({
    at: Number(n.created_at),
    ns: "a",
    kind: "announcements",
    id: Number(n.id),
    notice: { id: `a${n.id}`, title: n.title, detail: n.body, href: n.href || "/dashboard/review", at: n.created_at, unread: n.created_at > seen, tone: "info" as const },
  }));
  for (const m of moves)
    entries.push({
      at: Number(m.created_at),
      ns: "m",
      kind: "collection_alerts",
      id: Number(m.id),
      notice: {
        id: `m${m.id}`,
        title: `Your link now goes to ${m.detail.replace(/ \(.*\)$/, "")}`,
        detail: `${m.detail.match(/\((.*)\)$/)?.[1] ?? "The collection it pointed at closed"}. Change it under Collections.`,
        href: "/dashboard/collections",
        at: m.created_at,
        unread: m.created_at > seen,
        tone: "info" as const,
      },
    });
  // A callout's share links are run by the owner and A&R / Admins, so their rows (requests, opens, plays, downloads,
  // warnings) are read for them only: before the page is cut, so a Member's pages and unread count stay exact.
  const runsDesk = atLeast(user.role, "admin");
  // Share links: each request to join, until it's answered.
  const [rOlder, rArgs] = olderSql(cursor, "r", "r.created_at", "r.id");
  const asks = !runsDesk ? [] : await q.all<{ id: number; name: string; email: string; created_at: number; collection_id: number; collection: string }>(
    `SELECT r.id, r.name, r.email, r.created_at, r.collection_id, c.name AS collection FROM link_requests r JOIN collections c ON c.id = r.collection_id
     WHERE c.user_id = ? AND r.status = 'pending' AND ${rOlder} ORDER BY r.created_at DESC, r.id DESC LIMIT ?`,
    user.id,
    ...rArgs,
    take,
  );
  for (const r of asks)
    entries.push({
      at: Number(r.created_at),
      ns: "r",
      kind: "requests",
      id: Number(r.id),
      notice: {
        id: `r${r.id}`,
        title: `${r.name || r.email} asked to hear ${r.collection}`,
        detail: "Approve or decline under the collection's share links",
        href: `/dashboard/collections/${r.collection_id}`,
        at: r.created_at,
        unread: r.created_at > seen,
        tone: "info" as const,
      },
    });
  // Share links, the desk's side: first visit by each person, first plays, downloads, and security warnings.
  const LINK_TITLE: Record<string, (x: { email: string | null; collection: string; title: string | null }) => string> = {
    verified: (x) => `${x.email} opened ${x.collection}`,
    listened: (x) => `${x.email} played ${x.title ? `“${x.title}”` : "a track"}`,
    downloaded: (x) => `${x.email} downloaded ${x.title ? `“${x.title}”` : "a track"}`,
    requests_paused: (x) => `A share link for ${x.collection} stopped taking requests`,
    probed: (x) => `Someone may have your share link for ${x.collection}`,
  };
  const linksOn = await sharingOn();
  for (const e of linksOn && runsDesk ? await linkNoticesFor(user.id, olderSql(cursor, "l", "e.created_at", "e.id"), take) : []) {
    const warn = e.kind === "requests_paused" || e.kind === "probed";
    entries.push({
      at: Number(e.created_at),
      ns: "l",
      kind: LINK_KIND[e.kind] ?? "security",
      id: Number(e.id),
      notice: {
        id: `l${e.id}`,
        title: LINK_TITLE[e.kind]?.(e) ?? e.kind,
        detail: warn ? "It may have been shared publicly. Check the people and requests, or reset the link." : e.kind === "downloaded" || e.kind === "listened" ? `through a share link · ${e.collection}` : "through a share link",
        href: `/dashboard/collections/${e.collection_id}`,
        at: e.created_at,
        unread: e.created_at > seen,
        tone: warn ? "alert" : "info",
      },
    });
  }
  // Listen links from Projects: each play after 10 s heard, for the person who made the link only (teammates can't see
  // or manage these links). Listeners are anonymous.
  if (!user.actor_id || user.actor_id === user.id)
    for (const p of await musicLinkPlaysFor(user.id, olderSql(cursor, "p", "p.at", "p.id"), take))
      entries.push({
        at: Number(p.at),
        ns: "p",
        kind: "plays",
        id: Number(p.id),
        notice: {
          id: `p${p.id}`,
          title: `Someone played ${p.title ? `“${p.title}”` : "a track"}`,
          detail: "through your listen link",
          href: p.kind === "project" ? `/dashboard/projects/${p.item_id}` : "/dashboard/projects",
          at: Number(p.at),
          unread: Number(p.at) > seen,
          tone: "info",
        },
      });
  // Share links, the recipient's side: collections newly shared with this account.
  for (const l of linksOn ? await sharedLinksFor(user) : [])
    if (isOlder(cursor, "s", Number(l.added_at), Number(l.id)))
      entries.push({
        at: Number(l.added_at),
        ns: "s",
        kind: "shared",
        id: Number(l.id),
        notice: { id: `s${l.id}`, title: `${l.owner_name} shared ${l.collection_name} with you`, detail: "Private: listen while signed in", href: l.href, at: l.added_at, unread: l.added_at > seen, tone: "info" },
      });
  // Team notes (board #505, spec v2 §5a): a note a teammate left on a callout, a project or a project track. The title
  // and where only, never the note's text or who wrote it; the text is read on its own screen. Not your own notes, and
  // for a teammate only notes written since they joined (Safety, 11 Dec: as the notes list counts authors).
  const [nOlder, nArgs] = olderSql(cursor, "n", "n.created_at", "n.id");
  const notes = await q.all<{ id: number; created_at: number; collection_id: number | null; folder_id: number | null; library_track_id: number | null; place: string | null; track_folder: number | null }>(
    `SELECT n.id, n.created_at, n.collection_id, n.folder_id, n.library_track_id, COALESCE(c.name, f.name, lt.title) AS place, lt.folder_id AS track_folder
     FROM team_notes n LEFT JOIN collections c ON c.id = n.collection_id LEFT JOIN library_folders f ON f.id = n.folder_id
     LEFT JOIN library_tracks lt ON lt.id = n.library_track_id
     WHERE n.account_id = ? AND n.author_id IS DISTINCT FROM ? AND ${nOlder}
       AND (? = n.account_id OR n.created_at >= (SELECT m.created_at FROM account_members m WHERE m.account_id = n.account_id AND m.user_id = ?))
     ORDER BY n.created_at DESC, n.id DESC LIMIT ?`,
    user.id,
    user.actor_id ?? user.id,
    ...nArgs,
    user.actor_id ?? user.id,
    user.actor_id ?? user.id,
    take,
  );
  for (const n of notes)
    entries.push({
      at: Number(n.created_at),
      ns: "n",
      kind: "team_notes",
      id: Number(n.id),
      notice: {
        id: `n${n.id}`,
        title: `New team note on ${n.place ?? "a track"}`,
        detail: n.collection_id ? "Callout" : n.folder_id ? "Project" : "Project track",
        href: n.collection_id ? `/dashboard/collections/${n.collection_id}` : `/dashboard/projects/${n.folder_id ?? n.track_folder ?? ""}`.replace(/\/$/, ""),
        at: n.created_at,
        unread: n.created_at > seen,
        tone: "info" as const,
      },
    });
  for (const e of events) entries.push({ at: Number(e.created_at), ns: "e", id: Number(e.id), kind: e.type === "expired" ? "deletions" : "submissions", event: e });

  entries.sort(byBellOrder);
  const kept = entries.slice(0, limit);
  const last = kept.at(-1);
  let next = entries.length > limit && last ? cursorText(last) : null;
  // Kinds this person turned off are left out after the page is cut, so paging stays exact (a page may be shorter).
  const choices = await choicesFor(user.actor_id ?? user.id);
  const shown = kept.filter((x) => choices[x.kind] !== "off");
  // Tracks that came in one send still make one row, within the page.
  let history = [...shown.flatMap((x) => (x.notice ? [x.notice] : [])), ...bellRows(shown.flatMap((x) => (x.event ? [x.event] : [])), seen)];
  history.sort((a, b) => b.at - a.at);
  // A page that "off" emptied would look like the end of the history: read on, a few pages at most, so a bell that
  // shows only the first page (the website's) still finds older rows. Each page keeps its own exact cursor.
  for (let hop = 0; page.fill !== false && !history.length && next && hop < BELL_FILL_PAGES; hop++) {
    const more = await notificationsFor(user, { before: parseCursor(next), limit, fill: false });
    history = more.items;
    next = more.next;
  }
  if (!first) return { items: history, unread: history.filter((n) => n.unread).length, next };

  // Live alerts: shown while true.
  const alerts: Notice[] = [];
  const c = await activeCollection(user);
  const t = now();
  if (isPaused(user))
    alerts.push({
      id: "paused",
      title: "Your link is paused",
      detail: user.pause_until ? `Reopens ${shortDate(user.pause_until, user.tz)}` : "Switch them back on in the sidebar.",
      href: "/dashboard/floor",
      at: user.paused_at!,
      unread: false,
      tone: "alert",
    });
  if ((await capacity(user)).full)
    alerts.push({ id: "full", title: "Your desk is full", detail: "Your link has stopped taking uploads.", href: "/dashboard/plans", at: t, unread: true, tone: "alert" });
  if (choices.collection_alerts === "off") {
    // Turned off: no closing or closed alerts for the active collection.
  } else if (c && isClosed(c))
    alerts.push({ id: "closed", title: `“${c.name}” is closed`, detail: "Your link isn't taking uploads. Pick an open collection.", href: "/dashboard/collections", at: c.closes_at!, unread: c.closes_at! > seen, tone: "alert" });
  else if (c?.closes_at && c.closes_at - t < 3 * DAY)
    alerts.push({ id: "closing", title: `“${c.name}” closes soon`, detail: `Closes ${shortDate(c.closes_at, user.tz)}`, href: "/dashboard/collections", at: t, unread: t - DAY > seen, tone: "alert" });

  // Account teams: replies from members waiting for this person's approval.
  if (user.actor_id !== undefined && (await teamsOn(user.id)) && (await canApprove(user))) {
    const waiting = Number((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM held_replies WHERE account_id = ? AND status = 'waiting'", user.id))?.n ?? 0);
    if (waiting) alerts.push({ id: "held", title: `${waiting} ${waiting === 1 ? "reply is" : "replies are"} waiting for approval`, detail: "From members, before they go to senders.", href: "/dashboard/settings/team", at: t, unread: true, tone: "alert" });
  }

  const all = [...alerts, ...history];
  return { items: all, unread: all.filter((n) => n.unread).length, next };
}

/**
 * When this person last opened the bell on this desk. Your own desk keeps it on your account; on a team desk each
 * member has their own (on their team row), so one person reading doesn't mark the others' bells read.
 */
async function bellState(user: Pick<User, "id" | "actor_id">) {
  if (user.actor_id && user.actor_id !== user.id)
    return q.get<{ s: number | null }>("SELECT notifications_seen_at AS s FROM account_members WHERE account_id = ? AND user_id = ?", user.id, user.actor_id);
  return q.get<{ s: number | null }>("SELECT notifications_seen_at AS s FROM users WHERE id = ?", user.id);
}

/**
 * Opening the bell marks everything read for this person on this desk. Notifications never clear (owner, 8 Dec):
 * there is no Clear, and notifications_cleared_at is left as it is and no longer read.
 */
export async function markBell(user: Pick<User, "id" | "actor_id">) {
  const t = now();
  if (user.actor_id && user.actor_id !== user.id)
    await q.run("UPDATE account_members SET notifications_seen_at = ? WHERE account_id = ? AND user_id = ?", t, user.id, user.actor_id);
  else await q.run("UPDATE users SET notifications_seen_at = ? WHERE id = ?", t, user.id);
}

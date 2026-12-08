import "server-only";
import { activeCollection, capacity, isClosed, isPaused } from "./desk";
import { now, q, type User } from "./db";
import { linkNoticesFor, sharedLinksFor, sharingOn } from "./share-links";
import { canApprove, teamsOn } from "./account-members";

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

/** New submissions and auto-deletions since the bell was last opened, plus live alerts about the link. */
export async function notificationsFor(user: User) {
  const row = await bellState(user);
  const seen = row?.s ?? 0;
  const cleared = row?.c ?? 0;
  const events = await q.all<BellEvent>(
    // A copy added from Projects (board #406) reads "from your projects", never the owner's name.
    `SELECT e.id, e.type, e.track_id, e.created_at, t.title, CASE WHEN t.project_track_id IS NOT NULL THEN 'your projects' ELSE s.name END AS sender, c.name AS collection,
       COALESCE('r:' || t.release_id, 'b:' || t.batch_id) AS send
     FROM events e JOIN senders s ON s.id = e.sender_id AND s.user_id = e.user_id LEFT JOIN tracks t ON t.id = e.track_id AND t.user_id = e.user_id
     LEFT JOIN collections c ON c.id = t.collection_id AND c.user_id = e.user_id
     WHERE e.user_id = ? AND e.created_at > ? AND e.type IN ('submitted', 'expired') ORDER BY e.created_at DESC LIMIT 20`,
    user.id,
    cleared,
  );

  // The nightly job moved the link off a closed collection: say where it goes now.
  const moves = await q.all<{ id: number; detail: string; created_at: number }>(
    "SELECT id, detail, created_at FROM account_log WHERE user_id = ? AND action = 'link_rerouted' AND created_at > ? ORDER BY created_at DESC LIMIT 3",
    user.id,
    cleared,
  );
  const news = await q.all<{ id: number; title: string; body: string; href: string; created_at: number }>(
    "SELECT a.id, a.title, a.body, a.href, a.created_at FROM announcements a JOIN announcement_recipients r ON r.announcement_id = a.id AND r.user_id = ? WHERE a.created_at > ? ORDER BY a.created_at DESC LIMIT 5",
    user.id,
    cleared,
  );
  const items: Notice[] = news.map((n) => ({
    id: `a${n.id}`,
    title: n.title,
    detail: n.body,
    href: n.href || "/dashboard/review",
    at: n.created_at,
    unread: n.created_at > seen,
    tone: "info" as const,
  }));
  items.push(...moves.map((m) => ({
    id: `m${m.id}`,
    title: `Your link now goes to ${m.detail.replace(/ \(.*\)$/, "")}`,
    detail: `${m.detail.match(/\((.*)\)$/)?.[1] ?? "The collection it pointed at closed"}. Change it under Collections.`,
    href: "/dashboard/collections",
    at: m.created_at,
    unread: m.created_at > seen,
    tone: "info" as const,
  })));
  // Share links: each request to join, until it's answered.
  const asks = await q.all<{ id: number; name: string; email: string; created_at: number; collection_id: number; collection: string }>(
    `SELECT r.id, r.name, r.email, r.created_at, r.collection_id, c.name AS collection FROM link_requests r JOIN collections c ON c.id = r.collection_id
     WHERE c.user_id = ? AND r.status = 'pending' AND r.created_at > ? ORDER BY r.created_at DESC LIMIT 10`,
    user.id,
    cleared,
  );
  items.push(...asks.map((r) => ({
    id: `r${r.id}`,
    title: `${r.name || r.email} asked to hear ${r.collection}`,
    detail: "Approve or decline under the collection's share links",
    href: `/dashboard/collections/${r.collection_id}`,
    at: r.created_at,
    unread: r.created_at > seen,
    tone: "info" as const,
  })));
  // Share links, the owner's side: first visit by each person, downloads, and security warnings.
  const LINK_TITLE: Record<string, (x: { email: string | null; collection: string; title: string | null }) => string> = {
    verified: (x) => `${x.email} opened ${x.collection}`,
    downloaded: (x) => `${x.email} downloaded ${x.title ? `“${x.title}”` : "a track"}`,
    requests_paused: (x) => `A share link for ${x.collection} stopped taking requests`,
    probed: (x) => `Someone may have your share link for ${x.collection}`,
  };
  const linksOn = await sharingOn();
  for (const e of linksOn ? await linkNoticesFor(user.id, cleared) : []) {
    const warn = e.kind === "requests_paused" || e.kind === "probed";
    items.push({
      id: `l${e.id}`,
      title: LINK_TITLE[e.kind]?.(e) ?? e.kind,
      detail: warn ? "It may have been shared publicly. Check the people and requests, or reset the link." : e.kind === "downloaded" ? `through a share link · ${e.collection}` : "through a share link",
      href: `/dashboard/collections/${e.collection_id}`,
      at: e.created_at,
      unread: e.created_at > seen,
      tone: warn ? "alert" : "info",
    });
  }
  // Share links, the recipient's side: collections newly shared with this account.
  for (const l of (linksOn ? await sharedLinksFor(user) : []).filter((l) => l.added_at > cleared))
    items.push({ id: `s${l.id}`, title: `${l.owner_name} shared ${l.collection_name} with you`, detail: "Private: listen while signed in", href: l.href, at: l.added_at, unread: l.added_at > seen, tone: "info" });
  items.push(...bellRows(events, seen));
  items.sort((a, b) => b.at - a.at);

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
  if (c && isClosed(c))
    alerts.push({ id: "closed", title: `“${c.name}” is closed`, detail: "Your link isn't taking uploads. Pick an open collection.", href: "/dashboard/collections", at: c.closes_at!, unread: c.closes_at! > seen, tone: "alert" });
  else if (c?.closes_at && c.closes_at - t < 3 * DAY)
    alerts.push({ id: "closing", title: `“${c.name}” closes soon`, detail: `Closes ${shortDate(c.closes_at, user.tz)}`, href: "/dashboard/collections", at: t, unread: t - DAY > seen, tone: "alert" });

  // Account teams: replies from members waiting for this person's approval.
  if (user.actor_id !== undefined && (await teamsOn(user.id)) && (await canApprove(user))) {
    const waiting = Number((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM held_replies WHERE account_id = ? AND status = 'waiting'", user.id))?.n ?? 0);
    if (waiting) alerts.push({ id: "held", title: `${waiting} ${waiting === 1 ? "reply is" : "replies are"} waiting for approval`, detail: "From members, before they go to senders.", href: "/dashboard/settings/team", at: t, unread: true, tone: "alert" });
  }

  const all = [...alerts, ...items];
  return { items: all, unread: all.filter((n) => n.unread).length };
}

/**
 * When this person last opened and last cleared the bell on this desk. Your own desk keeps it on your account; on a
 * team desk each member has their own (on their team row), so one person's Clear doesn't empty the others' bells.
 */
async function bellState(user: Pick<User, "id" | "actor_id">) {
  if (user.actor_id && user.actor_id !== user.id)
    return q.get<{ s: number | null; c: number | null }>(
      "SELECT notifications_seen_at AS s, notifications_cleared_at AS c FROM account_members WHERE account_id = ? AND user_id = ?",
      user.id,
      user.actor_id,
    );
  return q.get<{ s: number | null; c: number | null }>("SELECT notifications_seen_at AS s, notifications_cleared_at AS c FROM users WHERE id = ?", user.id);
}

/** Opening (seen) or clearing (seen and cleared) the bell, for this person on this desk. */
export async function markBell(user: Pick<User, "id" | "actor_id">, clear: boolean) {
  const t = now();
  if (user.actor_id && user.actor_id !== user.id)
    await q.run(
      `UPDATE account_members SET notifications_seen_at = ?${clear ? ", notifications_cleared_at = ?" : ""} WHERE account_id = ? AND user_id = ?`,
      ...(clear ? [t, t] : [t]),
      user.id,
      user.actor_id,
    );
  else await q.run(`UPDATE users SET notifications_seen_at = ?${clear ? ", notifications_cleared_at = ?" : ""} WHERE id = ?`, ...(clear ? [t, t] : [t]), user.id);
}

import "server-only";
import { cache } from "react";
import { now, q, type Queryable } from "./db";
import { APP_URL, deliverLater, greetName, noLinks, queueMail, sendMail } from "./mail";
import { oneLine } from "./clean-text";
import { quoted } from "./email-html";
import { recordIncident } from "./incidents";
import { RETAIN_PASSED_DAYS, RETAIN_UNREVIEWED_DAYS } from "./plans";
import { choicesFor, type Choices } from "./notification-prefs";

/** How a receiver hears about new tracks. Emails go to the receiver's own address. */
export type NotifyPrefs = {
  id: number;
  email: string;
  name: string;
  email_verified_at: number | null;
  notify_submissions: "instant" | "digest" | "off";
  digest_hour: number;
  quiet_start: number | null;
  quiet_end: number | null;
  notify_alerts: number;
  notify_product: number;
  notify_marketing: number;
  tz: string;
  last_digest_at: number | null;
  alert_full_sent_at: number | null;
};

export const prefsForView = cache((userId: number) => prefsFor(userId));

export async function prefsFor(userId: number, db: Queryable = q) {
  return (await db.get<NotifyPrefs>(
    `SELECT id, email, name, email_verified_at, notify_submissions, digest_hour, quiet_start, quiet_end, notify_alerts, notify_product, notify_marketing, tz, last_digest_at, alert_full_sent_at
     FROM users WHERE id = ?`,
    userId,
  ))!;
}

/** The hour (0–23) at `ts` in the receiver's timezone. */
export function localHour(tz: string, ts = now()) {
  try {
    return Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(ts));
  } catch {
    return new Date(ts).getUTCHours();
  }
}

/** Quiet hours may wrap midnight (e.g. 23 → 8). */
export function inQuietHours(p: Pick<NotifyPrefs, "quiet_start" | "quiet_end" | "tz">, ts = now()) {
  if (p.quiet_start == null || p.quiet_end == null || p.quiet_start === p.quiet_end) return false;
  const h = localHour(p.tz, ts);
  return p.quiet_start < p.quiet_end ? h >= p.quiet_start && h < p.quiet_end : h >= p.quiet_start || h < p.quiet_end;
}

/** One new track, or several from one send, as the receiver's "new track" email. */
export type NewTrack = { id: number; title: string; artist: string; message: string; sender: string; collection: string | null };

/** The receiver's email about new tracks: one track keeps its own wording; a send of several lists them in one email. */
export function newTracksMail(p: Pick<NotifyPrefs, "id" | "email">, raw: NewTrack[]) {
  // Names and messages show as plain text; the button is the Listen line.
  const tracks = raw.map((x) => ({ ...x, title: noLinks(oneLine(x.title)), artist: noLinks(oneLine(x.artist)), sender: noLinks(oneLine(x.sender)), collection: x.collection && oneLine(x.collection), message: noLinks(x.message ?? "", 2000) }));
  const [t] = tracks;
  const many = tracks.length > 1;
  const to = t.collection ? ` to ${t.collection}` : "";
  return {
    unsubscribe: "submissions" as const,
    userId: p.id,
    audience: "receiver" as const,
    to: p.email,
    subject: many ? `New tracks: ${t.sender} sent ${tracks.length}` : `New track: ${t.artist} – ${t.title}`,
    body: [
      many ? `${t.sender} sent ${tracks.length} tracks${to}:\n\n${tracks.map((x) => `• ${x.artist} – ${x.title}`).join("\n")}` : `${t.sender} sent "${t.title}"${to}.`,
      // The sender's words as one quoted block.
      t.message ? `\n${quoted(t.message)}` : "",
      `\nListen: ${APP_URL}/dashboard?view=queue&s=all&t=${t.id}`,
      `\nChange how often you hear from us: ${APP_URL}/dashboard/settings/notifications`,
      "\n— FloorTest",
    ].join("\n"),
  };
}

/**
 * Inside the caller's transaction: claims the tracks the receiver hasn't been emailed about and queues one email for
 * them, if they hear about tracks straight away and it isn't quiet hours (otherwise the digest picks them up).
 * Returns the queued email's id, or null.
 */
export async function queueNewTracksNotice(db: Queryable, receiverId: number, trackIds: number[]) {
  if (!trackIds.length) return null;
  const p = await prefsFor(receiverId, db);
  if (p.notify_submissions !== "instant" || inQuietHours(p)) return null;
  // New tracks set to the bell only, or off, are never emailed (board #434 part B).
  if ((await choicesFor(receiverId, db)).submissions !== "email") return null;
  const marks = trackIds.map(() => "?").join(",");
  const claimed = await db.all<{ id: number }>(
    `UPDATE tracks SET receiver_notified_at = ? WHERE id IN (${marks}) AND user_id = ? AND receiver_notified_at IS NULL RETURNING id`,
    now(),
    ...trackIds,
    receiverId,
  );
  if (!claimed.length) return null;
  const ids = new Set(claimed.map((c) => c.id));
  const rows = await db.all<NewTrack>(
    `SELECT t.id, t.title, t.artist, t.message, s.name AS sender, c.name AS collection FROM tracks t
     JOIN senders s ON s.id = t.sender_id LEFT JOIN collections c ON c.id = t.collection_id WHERE t.id IN (${marks}) ORDER BY t.track_no NULLS LAST, t.created_at, t.id`,
    ...trackIds,
  );
  return queueMail(newTracksMail(p, rows.filter((r) => ids.has(r.id))), db);
}

/** Called after a single track is delivered. Instant mode emails now unless it's quiet hours; otherwise the digest picks it up. */
export async function notifyNewSubmission(receiverId: number, trackId: number) {
  // Queued with the mark, then sent straight away: a failed send is retried by the queue, never lost or sent twice.
  const id = await q.tx((db) => queueNewTracksNotice(db, receiverId, [trackId]));
  if (id) deliverLater(id);
}

/**
 * Storage emails, each sent once and re-armed when space frees up:
 * a heads-up at 80% of the desk, and a notice when the link pauses because it's full.
 */
export async function alertIfFull(receiverId: number, cap: { used: number; limit: number; full: boolean }) {
  const nearly = !cap.full && cap.used >= Math.ceil(cap.limit * 0.8);
  if (!cap.full) await q.run("UPDATE users SET alert_full_sent_at = NULL WHERE id = ? AND alert_full_sent_at IS NOT NULL", receiverId);
  if (!nearly && !cap.full) await q.run("UPDATE users SET alert_80_sent_at = NULL WHERE id = ? AND alert_80_sent_at IS NOT NULL", receiverId);
  if (!nearly && !cap.full) return;

  // Claim the alert atomically so two concurrent uploads can't both send it.
  const column = cap.full ? "alert_full_sent_at" : "alert_80_sent_at";
  const p = await q.get<{ email: string }>(
    `UPDATE users SET ${column} = ? WHERE id = ? AND notify_alerts = 1 AND ${column} IS NULL RETURNING email`,
    now(),
    receiverId,
  );
  if (!p) return;
  const plans = `${APP_URL}/dashboard/plans`;
  await sendMail({
    unsubscribe: "alerts",
    ...(cap.full
      ? {
          userId: receiverId,
          audience: "receiver",
          to: p.email,
          subject: "Your FloorTest link is paused",
          body: `Your desk is full (${cap.used} of ${cap.limit} tracks), so your link has stopped accepting uploads.\n\nClear some tracks, or move to a bigger plan (free during the beta), to reopen it: ${plans}\n\n— FloorTest`,
        }
      : {
          userId: receiverId,
          audience: "receiver",
          to: p.email,
          subject: "Your FloorTest desk is 80% full",
          body: `You're using ${cap.used} of ${cap.limit} tracks. When it's full, your link stops accepting uploads.\n\nClear tracks you've decided on, or see bigger plans (free during the beta): ${plans}\n\n— FloorTest`,
        }),
  });
}

const WARN_DAYS = 7;

/**
 * Daily: one email per receiver listing tracks that will be auto-deleted within a week,
 * so nothing disappears without notice. Each track is only warned about once.
 */
export async function warnExpiring(at = now()) {
  const day = 86_400_000;
  const rows = await q.all<{ id: number; user_id: number; title: string; artist: string; decision: string | null; email: string }>(
    `SELECT t.id, t.user_id, t.title, t.artist, t.decision, u.email FROM tracks t JOIN users u ON u.id = t.user_id
     WHERE t.deleted_at IS NULL AND t.expiry_warned_at IS NULL AND t.project_track_id IS NULL AND u.notify_alerts = 1 AND u.suspended_at IS NULL AND (
       (t.decision IS NULL AND t.created_at < ?) OR (t.decision = 'passed' AND t.decided_at < ?))
     ORDER BY t.user_id, t.created_at LIMIT 2000`,
    at - (RETAIN_UNREVIEWED_DAYS - WARN_DAYS) * day,
    at - (RETAIN_PASSED_DAYS - WARN_DAYS) * day,
  );
  const byUser = new Map<number, typeof rows>();
  for (const r of rows) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r]);
  for (const [userId, list] of byUser) {
    const undecided = list.filter((r) => !r.decision).length;
    const ids = list.map((r) => r.id);
    const marks = ids.map(() => "?").join(",");
    // Marked and queued together, so a crash or rerun can't warn twice; the queue retries a failed send.
    await q.tx(async (db) => {
      const claimed = await db.run(`UPDATE tracks SET expiry_warned_at = ? WHERE id IN (${marks}) AND expiry_warned_at IS NULL`, at, ...ids);
      if (!claimed.changes) return;
      await queueMail(
        {
          unsubscribe: "alerts",
          userId,
          audience: "receiver",
          to: list[0].email,
          subject: `${list.length} track${list.length === 1 ? "" : "s"} will be deleted in ${WARN_DAYS} days`,
          body: [
            `These tracks are deleted automatically in about ${WARN_DAYS} days:`,
            "",
            ...list.slice(0, 20).map((r) => `- ${oneLine(r.artist)} – ${oneLine(r.title)}${r.decision ? " (Not for me)" : ""}`),
            list.length > 20 ? `…and ${list.length - 20} more.` : "",
            "",
            undecided
              ? `Keep anything you want to hold on to: ${APP_URL}/dashboard?view=list&s=review`
              : `Nothing to do if you're happy for them to go. Changed your mind? ${APP_URL}/dashboard?view=list&s=passed`,
            "",
            "— FloorTest",
          ].join("\n"),
        },
        db,
      );
    });
  }
  return { warned: rows.length, receivers: byUser.size };
}

type Pending = { id: number; title: string; artist: string; sender: string };

const DAY_MS = 86_400_000;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Plays and downloads since the last digest, as counts, for a person who chose email for them (board #434, owner "Yes,
 * digest only"): never their own email of their own. Counts only; no listener names (those wait on the owner).
 */
async function activityLines(userId: number, since: number, c: Choices) {
  const lines: string[] = [];
  if (c.plays === "email") {
    const shared = await q.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM link_events e JOIN collection_links l ON l.id = e.link_id JOIN collections c ON c.id = l.collection_id
       WHERE c.user_id = ? AND e.kind = 'listened' AND e.created_at > ?`,
      userId,
      since,
    );
    const open = await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM music_link_plays p JOIN music_links l ON l.id = p.link_id WHERE l.user_id = ? AND p.at > ?", userId, since);
    const n = Number(shared?.n ?? 0) + Number(open?.n ?? 0);
    if (n) lines.push(`• ${plural(n, "play")} through your links`);
  }
  if (c.downloads === "email") {
    const d = await q.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM link_events e JOIN collection_links l ON l.id = e.link_id JOIN collections c ON c.id = l.collection_id
       WHERE c.user_id = ? AND e.kind = 'downloaded' AND e.created_at > ?`,
      userId,
      since,
    );
    const n = Number(d?.n ?? 0);
    if (n) lines.push(`• ${plural(n, "download")} through your links`);
  }
  return lines;
}

/**
 * Queues one receiver's digest of tracks they haven't been emailed about; the mail job sends it. Returns how many tracks it
 * covered. The tracks are marked and the email queued in one transaction: one never exists without the other.
 */
export async function sendDigest(userId: number) {
  const p = await prefsFor(userId);
  const c = await choicesFor(userId);
  // New tracks are emailed only when the person chose email for them and hasn't turned track emails off.
  const tracksByEmail = c.submissions === "email" && p.notify_submissions !== "off";
  const items = tracksByEmail
    ? await q.all<Pending>(
        `SELECT t.id, t.title, t.artist, s.name AS sender FROM tracks t JOIN senders s ON s.id = t.sender_id
         WHERE t.user_id = ? AND t.deleted_at IS NULL AND t.receiver_notified_at IS NULL AND t.decision IS NULL
           AND t.project_track_id IS NULL
         ORDER BY t.created_at`,
        userId,
      )
    : [];
  const activity = await activityLines(userId, p.last_digest_at ?? now() - DAY_MS, c);
  if (!items.length && !activity.length) {
    await q.run("UPDATE users SET last_digest_at = ? WHERE id = ?", now(), userId);
    return 0;
  }
  const marks = items.map(() => "?").join(",");
  const lines = items.slice(0, 25).map((t) => `• ${oneLine(t.artist)} – ${oneLine(t.title)} (from ${oneLine(t.sender)})`);
  if (items.length > 25) lines.push(`• …and ${items.length - 25} more`);
  if (activity.length) lines.push(...(lines.length ? [""] : []), ...activity);
  return q.tx(async (db) => {
    // This digest is claimed first: a second run at the same moment finds last_digest_at already moved and sends nothing
    // (an activity-only digest has no tracks to claim).
    const mine = await db.get<{ id: number }>(
      "UPDATE users SET last_digest_at = ? WHERE id = ? AND COALESCE(last_digest_at, -1) = ? RETURNING id",
      now(),
      userId,
      p.last_digest_at ?? -1,
    );
    if (!mine) return 0;
    // The tracks are claimed in the same transaction too, so no other path emails them twice.
    const claimed = items.length
      ? await db.all<{ id: number }>(
          `UPDATE tracks SET receiver_notified_at = ? WHERE id IN (${marks}) AND receiver_notified_at IS NULL RETURNING id`,
          now(),
          ...items.map((t) => t.id),
        )
      : [];
    if (items.length && !claimed.length) return 0;
    await queueMail(
      {
        // The link stops what the digest carries: track emails, play and download emails, or both (owner, 8 Dec).
        unsubscribe: items.length && activity.length ? "digest" : items.length ? "submissions" : "activity",
        userId,
        audience: "receiver",
        to: p.email,
        subject: items.length ? `${plural(items.length, "new track")} waiting on FloorTest` : "New activity on your FloorTest links",
        body: [`Hi ${greetName({ name: p.name, email_verified_at: p.email_verified_at })},`, "", ...lines, "", `Start listening: ${APP_URL}/dashboard`, "", `Digest settings: ${APP_URL}/dashboard/settings/notifications`, "", "— FloorTest"].join("\n"),
      },
      db,
    );
    // The count stays tracks only: sendDigestNow and the run report count tracks.
    return items.length;
  });
}

/**
 * Scheduled job. Digest users get their summary at their chosen hour; instant users get anything
 * held back by quiet hours once those hours end. A receiver is due when their target hour has
 * passed since their last digest, so an hourly schedule hits the hour exactly and a daily one
 * (Vercel Hobby) still sends once a day.
 */
export async function runDigests(at = now()) {
  // Also anyone who chose email for plays or downloads, whatever their track emails: those come only in the digest.
  const users = await q.all<Pick<NotifyPrefs, "id" | "notify_submissions" | "digest_hour" | "quiet_start" | "quiet_end" | "tz" | "last_digest_at"> & { activity: boolean }>(
    `SELECT u.id, u.notify_submissions, u.digest_hour, u.quiet_start, u.quiet_end, u.tz, u.last_digest_at,
       EXISTS (SELECT 1 FROM notification_prefs n WHERE n.user_id = u.id AND n.kind IN ('plays', 'downloads') AND n.channel = 'email') AS activity
     FROM users u WHERE u.suspended_at IS NULL AND (u.notify_submissions IN ('digest', 'instant')
       OR EXISTS (SELECT 1 FROM notification_prefs n WHERE n.user_id = u.id AND n.kind IN ('plays', 'downloads') AND n.channel = 'email'))`,
  );
  let sent = 0;
  let failed = 0;
  for (const p of users) {
    // As before: digest users at their hour, instant users when quiet hours end. Someone with neither who chose email
    // for plays or downloads gets those at the digest hour.
    let target = p.notify_submissions === "digest" ? p.digest_hour : p.notify_submissions === "instant" ? p.quiet_end : null;
    if (target == null && p.activity) target = p.digest_hour;
    if (target == null) continue;
    if (p.notify_submissions === "instant" && inQuietHours(p, at)) continue;
    const hoursSince = (localHour(p.tz, at) - target + 24) % 24;
    const lastTarget = at - (at % 3_600_000) - hoursSince * 3_600_000;
    if (p.last_digest_at && p.last_digest_at >= lastTarget) continue;
    // One receiver's problem never stops everyone else's digest.
    try {
      if (await sendDigest(p.id)) sent++;
    } catch (e) {
      failed++;
      console.error("[digest] receiver", p.id, e);
    }
  }
  if (failed) await recordIncident("email_failed", `${failed} digest${failed === 1 ? "" : "s"} could not be sent`, "They'll be retried on the next run.");
  return sent;
}

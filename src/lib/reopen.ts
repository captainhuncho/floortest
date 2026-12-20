/**
 * Keeping a receiver's link alive.
 *
 * Two things live here: "Email me when it reopens" (senders who hit a closed, full or paused link leave an address and
 * get one email when the link takes uploads again), and the nightly re-route that moves a link off a collection whose
 * closing date has passed, onto the receiver's newest open one, so a link never sits dead by accident.
 */
import "server-only";
import crypto from "node:crypto";
import { audit } from "./audit";
import { oneLine } from "./clean-text";
import { now, q, USER_COLUMNS, type Collection, type User } from "./db";
import { activeCollection, capacity, isClosed, isPaused } from "./desk";
import { emailText } from "./email-copy";
import { APP_URL, deliverLater, greetName, noLinks, queueMail, sendMailLater } from "./mail";
import { normalEmail } from "./email-normal";
import { allow } from "./ratelimit";
import { hashToken } from "./token-hash";

type LinkUser = Pick<User, "id" | "name" | "handle" | "plan" | "paused_at" | "pause_until" | "active_collection_id">;

/** Whether floortest.app/<handle> takes uploads right now (the same rules the public page applies). */
export async function linkAccepting(u: LinkUser) {
  if (isPaused(u)) return false;
  const c = await activeCollection(u);
  if (!c || isClosed(c)) return false;
  return !(await capacity(u)).full;
}

/** How long the "confirm it's you" link works. */
const CONFIRM_MS = 24 * 3_600_000;

/**
 * A sender asks to hear when this receiver's link reopens. The address was only typed in, so the first email just asks
 * it to confirm (H76): the request is armed only when that single-use link is opened. Quiet about duplicates: an
 * address already confirmed gets nothing new; an unconfirmed one gets a fresh link (at most 3 a day). Returns the
 * link's key when a confirmation email was queued (for tests), else null.
 */
export async function requestReopenAlert(userId: number, email: string): Promise<string | null> {
  const to = normalEmail(email);
  const token = crypto.randomBytes(24).toString("base64url");
  const at = now();
  const row = await q.get<{ id: number }>(
    `INSERT INTO reopen_alerts (user_id, email, created_at, confirm_hash, confirm_expires_at) VALUES (?,?,?,?,?)
     ON CONFLICT (user_id, email) WHERE sent_at IS NULL DO UPDATE SET confirm_hash = excluded.confirm_hash, confirm_expires_at = excluded.confirm_expires_at
     WHERE reopen_alerts.confirmed_at IS NULL RETURNING id`,
    userId,
    to,
    at,
    hashToken(token),
    at + CONFIRM_MS,
  );
  if (!row || !(await allow("reopen_confirm_email", to, 3, 24 * 3_600_000))) return null;
  const receiver = await q.get<{ name: string }>("SELECT name FROM users WHERE id = ?", userId);
  await sendMailLater({
    userId: null,
    audience: "sender",
    to,
    secrets: [token],
    subject: "Confirm your FloorTest reopen alert",
    body: [
      "Hi,",
      "",
      `Someone (hopefully you) asked for one email when ${noLinks(oneLine(receiver?.name ?? "a receiver"))}'s FloorTest link takes music again. Confirm here:`,
      `${APP_URL}/sent/reopen/${token}`,
      "",
      "The link works once, for 24 hours. If it wasn't you, ignore this email and you won't hear from us.",
      "",
      "— FloorTest",
    ].join("\n"),
  });
  return token;
}

/** The confirmation link was opened: the request is armed. False for an unknown, used or expired link. */
export async function confirmReopenAlert(token: string) {
  if (!token || token.length > 64) return false;
  const r = await q.run(
    "UPDATE reopen_alerts SET confirmed_at = ?, confirm_hash = NULL WHERE confirm_hash = ? AND confirm_expires_at > ? AND sent_at IS NULL AND confirmed_at IS NULL",
    now(),
    hashToken(token),
    now(),
  );
  return r.changes > 0;
}

/** How many reopen emails a receiver's own click sends (after the page has answered); the nightly run sends the rest. */
const IN_REQUEST = 50;

/**
 * If the receiver's link takes uploads again, every pending request gets its one email. Called after the actions that
 * can reopen a link (switching collection, editing a closing date, resuming): there, `inRequest` sends at most 50,
 * after the page has answered, so the receiver's click never waits on email. Nightly (time-based reopenings, a
 * re-route, and anyone left over) queues up to 200 per receiver for the email queue. Each row is claimed with its email
 * so a retry can't email twice; the email queue retries a send that fails.
 */
export async function sendReopenAlerts(userId: number, { inRequest = false } = {}) {
  const u = await q.get<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ? AND suspended_at IS NULL`, userId);
  if (!u || !(await linkAccepting(u))) return 0;
  const pending = await q.all<{ id: number; email: string }>(
    "SELECT id, email FROM reopen_alerts WHERE user_id = ? AND sent_at IS NULL AND confirmed_at IS NOT NULL ORDER BY created_at LIMIT ?",
    userId,
    inRequest ? IN_REQUEST : 200,
  );
  const copy = await emailText("link_reopened", { receiver: u.name, link: `${APP_URL}/${u.handle}` });
  let sent = 0;
  for (const r of pending) {
    // Marked and queued together; the email queue retries a failed send with the same key (Batch B, 28 Oct).
    const id = await q.tx(async (db) => {
      const claimed = await db.run("UPDATE reopen_alerts SET sent_at = ? WHERE id = ? AND sent_at IS NULL AND confirmed_at IS NOT NULL", now(), r.id);
      return claimed.changes ? queueMail({ userId, audience: "sender", to: r.email, ...copy }, db) : null;
    });
    if (!id) continue;
    if (inRequest) deliverLater(id);
    sent++;
  }
  return sent;
}

/** Nightly: every receiver with pending requests whose link is open again gets them sent. */
export async function sweepReopenAlerts() {
  const users = await q.all<{ user_id: number }>("SELECT DISTINCT user_id FROM reopen_alerts WHERE sent_at IS NULL AND confirmed_at IS NOT NULL LIMIT 500");
  let sent = 0;
  for (const { user_id } of users) sent += await sendReopenAlerts(user_id);
  return sent;
}

/**
 * Only for receivers who turned it on (Settings → Receiving, off by default): a link pointed at a collection whose
 * closing date has passed moves to their newest open collection (no closing date, or one still ahead, and not full).
 * Full collections are left alone: that's the receiver's cap at work. The move is logged on the account, shows in the
 * bell and is emailed, so the receiver always knows where their link goes.
 */
export async function rerouteClosedLinks(at = now()) {
  const stuck = await q.all<{ id: number; name: string; first_name: string | null; email: string; email_verified_at: number | null; handle: string; closed_name: string; closes_at: number }>(
    `SELECT u.id, u.name, u.first_name, u.email, u.email_verified_at, u.handle, c.name AS closed_name, c.closes_at FROM users u JOIN collections c ON c.id = u.active_collection_id
     WHERE u.suspended_at IS NULL AND u.reroute_closed = 1 AND c.closes_at IS NOT NULL AND c.closes_at <= ? AND c.full_at IS NULL LIMIT 500`,
    at,
  );
  let moved = 0;
  for (const u of stuck) {
    const next = await q.get<Collection>(
      `SELECT * FROM collections WHERE user_id = ? AND id <> ? AND full_at IS NULL AND (closes_at IS NULL OR closes_at > ?) ORDER BY created_at DESC LIMIT 1`,
      u.id,
      (await q.get<{ id: number }>("SELECT active_collection_id AS id FROM users WHERE id = ?", u.id))!.id,
      at,
    );
    if (!next) continue;
    const r = await q.run("UPDATE users SET active_collection_id = ? WHERE id = ? AND active_collection_id <> ?", next.id, u.id, next.id);
    if (!r.changes) continue;
    await audit(u.id, "link_rerouted", `${next.name} (${u.closed_name} closed)`);
    await sendMailLater({
      userId: u.id,
      audience: "receiver",
      to: u.email,
      ...(await emailText("link_rerouted", {
        name: greetName(u),
        closed: u.closed_name,
        collection: next.name,
        link: `${APP_URL}/${u.handle}`,
        settings_url: `${APP_URL}/dashboard/settings/receiving`,
      })),
    });
    await sendReopenAlerts(u.id);
    moved++;
  }
  return moved;
}

/** Retention: the nightly clean-up of old records and of tracks past their retention. */
import { reopenCallouts } from "./desk";
import "server-only";
import { drainNow, queueDeletion, retireTrackFiles } from "./deletion";
import { WEB_IDLE_MS } from "./sessions";
import { now, q } from "./db";
import { RETAIN_PASSED_DAYS, RETAIN_UNREVIEWED_DAYS } from "./plans";
import { CLAIM_MS, HELD_EXPIRED, heldCutoffs, UPLOAD_TTL } from "./intake";
import { CLAIM_KEEP_MS } from "./once";
import { reconcileFiles } from "./file-reservations";
import { drainOutbox } from "./mail";
import { sendDueReceipts } from "./send-receipts";
import { purgeLinkRecords } from "./share-links";
import { safeFailure } from "./safe-failure";
import { purgeMusicLinks } from "./music-links";
import { uploadsPaused } from "./switches";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * Retention and cleanup. Runs from the daily cron; also opportunistically (at most every
 * 10 minutes per server instance) so single-server installs don't depend on a scheduler.
 */
/**
 * How long records are kept before the nightly clean-up deletes them (days). The admin log isn't here on purpose: it
 * is kept for good and nothing deletes from it (owner, 6 Nov: "No admin can delete admin logs").
 */
/** Days an account that never confirmed its email keeps its link name (see cleanupRecords). */
/** Rows of an account on legal hold stay put (account-deletion.ts setLegalHold). Needs a user_id column. */
const NOT_HELD = "NOT EXISTS (SELECT 1 FROM users h WHERE h.id = user_id AND h.legal_hold_at IS NOT NULL)";

export const UNCONFIRMED_HANDLE_DAYS = 7;
/** How long a link name freed that way stays held before anyone can take it (owner, 14 Nov: never claimable at once). */
export const FREED_HANDLE_HOLD_DAYS = 30;
export const KEEP_DAYS = { outbox: 90, incidents: 90, events: 730, account_log: 365 } as const;
/** Proof of Terms acceptance (owner, 15 Nov): 6 years after the account is deleted, or after a sender's tick. */
export const TERMS_PROOF_YEARS = 6;

/** The same moment `years` calendar years earlier (UTC), so leap days don't shorten the 6 years. */
export const yearsBefore = (t: number, years: number) => {
  const d = new Date(t);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.getTime();
};

/**
 * Terms acceptance records (lib/terms-record.ts). A deleted account's rows lose their user_id; the first clean-up after
 * that stamps when, and the rows go 6 years later. A sender's rows go 6 years after the tick. Nothing else is kept on
 * them: name, email, version, time and the text's hash.
 */
export async function purgeTermsProof(t: number, until: number) {
  await q.run("UPDATE terms_acceptances SET account_deleted_at = ? WHERE kind = 'account' AND user_id IS NULL AND account_deleted_at IS NULL", t);
  const cutoff = yearsBefore(t, TERMS_PROOF_YEARS);
  return (
    (await deleteInBatches("terms_acceptances", "kind = 'account' AND account_deleted_at < ?", [cutoff], until)) +
    (await deleteInBatches("terms_acceptances", "kind = 'sender' AND accepted_at < ?", [cutoff], until))
  );
}

const BATCH = 5000;

/** The nightly job stops starting new batches after this, so it always finishes inside the function's time limit. */
const PURGE_BUDGET_MS = 150_000;

/** Deletes matching rows a batch at a time (so one huge delete never locks a table), until none are left or time runs out. */
async function deleteInBatches(table: string, where: string, args: unknown[], until: number) {
  let total = 0;
  for (;;) {
    const r = await q.run(`DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE ${where} LIMIT ${BATCH})`, ...args);
    total += r.changes ?? 0;
    if ((r.changes ?? 0) < BATCH || Date.now() > until) return total;
  }
}

/**
 * Short-lived and old records: rate limits, sessions, codes, speed timings, job history, usage counts, sent-email copies,
 * handled incidents, old events and logs. Cheap, and safe to run any time, so it doesn't wait for the backup.
 */
export async function cleanupRecords(t = now(), until = Date.now() + PURGE_BUDGET_MS) {
  // Rate limits look back at most 24h, so IP addresses aren't kept longer than 48h.
  await q.run("DELETE FROM rate_events WHERE created_at < ?", t - 2 * DAY);
  // Webhook event IDs only need to outlive the provider's retries (days), so 30 is plenty.
  await q.run("DELETE FROM webhook_receipts WHERE received_at < ?", t - 30 * DAY);
  // Once-only claims (replies) only need to outlive their repeat window.
  await q.run("DELETE FROM request_claims WHERE created_at < ?", t - CLAIM_KEEP_MS);
  // Expired sessions, and browser sessions nobody has used for WEB_IDLE_MS (the app's refresh tokens are exempt).
  await q.run("DELETE FROM sessions WHERE expires_at < ? OR (kind = 'web' AND COALESCE(last_seen_at, created_at) < ?)", t, t - WEB_IDLE_MS);
  await q.run("DELETE FROM password_resets WHERE expires_at < ?", t - DAY);
  await q.run("DELETE FROM login_codes WHERE expires_at < ?", t);
  await q.run("DELETE FROM sign_in_codes WHERE expires_at < ?", t);
  await q.run("DELETE FROM passkey_challenges WHERE expires_at < ?", t);
  await q.run("DELETE FROM app_refresh_spent WHERE expires_at < ?", t);
  await q.run("DELETE FROM two_step_tickets WHERE expires_at < ?", t);
  await q.run("DELETE FROM sender_links WHERE expires_at < ?", t);
  await q.run("DELETE FROM handle_history WHERE expires_at < ?", t);
  await q.run("DELETE FROM released_handles WHERE expires_at < ?", t);
  // An account that never confirmed its email doesn't hold a link name for long (Safety audit, 13 Nov; owner's yes): after
  // UNCONFIRMED_HANDLE_DAYS the name is let go. The account keeps a placeholder nobody can type ("-u<id>": a link name
  // must start with a letter or number) and picks a new name if it confirms later. Accounts that own tracks or have
  // received uploads keep their name (owner, 14 Nov: real accounts from before confirmation was required, whose links
  // and receipts are out in the world). A freed name is held FREED_HANDLE_HOLD_DAYS before anyone can take it.
  await q.run(
    `WITH gone AS (
       SELECT id, handle FROM users u
       WHERE email_verified_at IS NULL AND created_at < ? AND handle NOT LIKE '-%'
         AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.user_id = u.id)
         AND NOT EXISTS (SELECT 1 FROM uploads p WHERE p.receiver_id = u.id)
         AND NOT EXISTS (SELECT 1 FROM library_tracks l WHERE l.user_id = u.id)
       FOR UPDATE
     ), renamed AS (
       UPDATE users SET handle = '-u' || users.id::text FROM gone WHERE users.id = gone.id RETURNING gone.handle
     )
     INSERT INTO released_handles (handle, released_at, expires_at) SELECT handle, ?, ? FROM renamed
     ON CONFLICT (handle) DO UPDATE SET released_at = excluded.released_at, expires_at = GREATEST(released_handles.expires_at, excluded.expires_at)`,
    t - UNCONFIRMED_HANDLE_DAYS * DAY,
    t,
    t + FREED_HANDLE_HOLD_DAYS * DAY,
  );
  await q.run("DELETE FROM tap_timings WHERE created_at < ?", t - 30 * DAY);
  // "Email me when it reopens": a sent request has done its job; one nobody answered in a year is stale; one whose
  // confirmation link expired unopened was never wanted.
  await q.run(
    "DELETE FROM reopen_alerts WHERE (sent_at IS NOT NULL AND sent_at < ?) OR created_at < ? OR (confirmed_at IS NULL AND confirm_expires_at < ?)",
    t - 30 * DAY,
    t - 365 * DAY,
    t,
  );
  // A waitlist "no thanks" marker lasts 2 years unless the address makes an account first (owner, 27 Nov; board #176).
  await q.run("DELETE FROM waitlist_declined WHERE created_at < ?", t - 2 * 365 * DAY);
  // A waitlist entry lasts 12 months from joining (owner, 27 Nov; board #169). Sign-up deletes it at once; one that a
  // sign-up raced past (listed just as the account was made) goes here too (Safety).
  await q.run("DELETE FROM waitlist WHERE created_at < ? OR lower(email) IN (SELECT lower(email) FROM users)", t - 365 * DAY);
  await q.run("DELETE FROM job_runs WHERE started_at < ?", t - 90 * DAY);
  await q.run("DELETE FROM feature_use WHERE day < ?", new Date(t - 400 * DAY).toISOString().slice(0, 10));
  await q.run("DELETE FROM visit_counts WHERE day < ?", new Date(t - 400 * DAY).toISOString().slice(0, 10));
  const removed = {
    emails: await deleteInBatches("outbox", "created_at < ?", [t - KEEP_DAYS.outbox * DAY], until),
    incidents: await deleteInBatches("incidents", "created_at < ? AND (resolved_at IS NOT NULL OR kind = 'upload_rejected')", [t - KEEP_DAYS.incidents * DAY], until),
    events: await deleteInBatches("events", `created_at < ? AND ${NOT_HELD}`, [t - KEEP_DAYS.events * DAY], until),
    accountLog: await deleteInBatches("account_log", `created_at < ? AND ${NOT_HELD}`, [t - KEEP_DAYS.account_log * DAY], until),
    shareLinks: await purgeLinkRecords(t),
    termsProof: await purgeTermsProof(t, until),
    musicLinks: await purgeMusicLinks(t),
  };
  return removed;
}

export async function purgeExpired({ force = false } = {}) {
  const g = globalThis as typeof globalThis & { __floortestPurgeAt?: number };
  const t = now();
  const until = Date.now() + PURGE_BUDGET_MS;
  if (!force && g.__floortestPurgeAt && t - g.__floortestPurgeAt < 10 * 60_000) return { expired: 0, abandoned: 0 };
  g.__floortestPurgeAt = t;

  // Old records (cleanupRecords) are cleared only by the nightly route, before its backup: an opportunistic run starts
  // after a dashboard page and shares that instance's few database connections with the next clicks, so it stays
  // short. Expiry never waits for this: sessions, codes and links are checked against their expiry when read.

  // A held upload (waiting for its virus check) isn't abandoned: the held-uploads job tells its sender and removes it
  // after HELD_TTL (a scanner hold has no daily clock; every hold goes HELD_SCANNER_MAX after its upload started, src/lib/intake.ts); this only catches one that job somehow
  // missed, an hour later. One being saved right now (a live claim) isn't abandoned
  // either: its file would be deleted under the save.
  // While "Pause all uploads" is on, no held upload goes: the job above isn't running for them either.
  const heldToo = (await uploadsPaused()) ? "" : ` OR (${HELD_EXPIRED})`;
  const abandoned = await q.all<{ id: string; file_key: string }>(
    `SELECT id, file_key FROM uploads WHERE created_at < ? AND (held_at IS NULL${heldToo}) AND (claimed_at IS NULL OR claimed_at < ?) LIMIT 500`,
    t - UPLOAD_TTL,
    ...(heldToo ? heldCutoffs(t - 3_600_000) : []),
    t - CLAIM_MS,
  );
  if (abandoned.length)
    await q.tx(async (db) => {
      await queueDeletion(db, abandoned.map((u) => u.file_key), "upload abandoned", t);
      await db.run(`DELETE FROM uploads WHERE id IN (${abandoned.map(() => "?").join(",")})`, ...abandoned.map((u) => u.id));
    });
  // Covers, collection artwork and site images that nothing points to a week after upload (src/lib/file-reservations.ts).
  const unreferenced = await reconcileFiles(t);
  // Emails still waiting: sends whose receipt never went (src/lib/send-receipts.ts), retries, and any whose send a crash
  // or a closed connection cut off (src/lib/mail.ts).
  await sendDueReceipts(t).catch((e) => console.error("[retention] send receipts", e));
  const outbox = await drainOutbox().catch(async (e) => {
    const f = await safeFailure(e, "Sending waiting emails during the clean-up failed", { kind: "cron_failed", path: "/api/cron/purge" });
    return { error: f.error, ref: f.ref };
  });

  // Retention deletes people's tracks, so it only runs from the nightly job, right after a successful backup.
  if (!force) {
    await drainNow();
    return { expired: 0, abandoned: abandoned.length, unreferenced, outbox, deletions: null };
  }
  // Past retention, 200 at a time (one transaction each), until none are left or the time budget is used.
  // A legal hold keeps everything on that account, so its tracks don't expire while it lasts (owner, 15 Nov).
  const due = `deleted_at IS NULL AND ((decision IS NULL AND created_at < ?) OR (decision = 'passed' AND decided_at < ?)) AND ${NOT_HELD}`;
  const dueArgs = [t - RETAIN_UNREVIEWED_DAYS * DAY, t - RETAIN_PASSED_DAYS * DAY];
  let expired = 0;
  for (;;) {
    const batch = await q.all<{ id: number }>(`SELECT id FROM tracks WHERE ${due} ORDER BY id LIMIT 200`, ...dueArgs);
    if (!batch.length) break;
    const ids = batch.map((b) => b.id);
    const marks = ids.map(() => "?").join(",");
    await q.tx(async (db) => {
      await retireTrackFiles(db, ids, "retention");
      await db.run(`UPDATE tracks SET deleted_at = ?, file_key = NULL, art_key = NULL WHERE id IN (${marks})`, t, ...ids);
      await reopenCallouts(db);
      await db.run(
        `INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) SELECT user_id, sender_id, id, 'expired', '', ? FROM tracks WHERE id IN (${marks})`,
        t,
        ...ids,
      );
    });
    expired += ids.length;
    if (batch.length < 200 || Date.now() > until) break;
  }
  const deletions = await drainNow();
  const left = await q.count(`SELECT COUNT(*) AS n FROM tracks WHERE ${due}`, ...dueArgs);
  // deletions: files removed from storage tonight; left: tracks past retention still waiting (only if time ran out)
  return { expired, abandoned: abandoned.length, unreferenced, outbox, left, deletions };
}

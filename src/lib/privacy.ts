import "server-only";
import { now, q, type Queryable } from "@/lib/db";
import { accountKeys, discardFiles, drainNow, queueDeletion, trackKeys } from "@/lib/deletion";
import { forgetLinkEmail, forgetLinkPerson, linkDataFor } from "@/lib/share-links";
import { DELETED_HANDLE_HOLD_DAYS } from "@/lib/accounts";
import { normalEmail } from "./email-normal";

/**
 * Deletes an account and everything it owns. Every file (audio, stems, unfinished uploads, cover) is queued
 * for deletion in the same transaction that removes the rows, so none is lost if storage is slow or down.
 * What is held under its email address goes too, as when a sender is erased: messages it wrote in (before or after
 * signing up), a partner note, waitlist, newsletter and reopen entries, and emails sent to it. An email still waiting
 * to send stays, so the "your account was deleted" email goes out; the outbox clean-up removes it later. The
 * unsubscribe list (email_suppressions) and the admin log stay.
 */
/**
 * Deletes an account and everything it owns. `stillDue`, when given, runs first inside the same transaction with the
 * account row locked; if it says no, nothing is deleted and this returns false (account-deletion.ts: a hold or a change
 * that lands between the nightly job's check and the purge wins).
 */
export async function purgeAccount(userId: number, stillDue?: (db: Queryable) => Promise<boolean>) {
  const done = await q.tx(async (db) => {
    if (stillDue) {
      await db.get("SELECT id FROM users WHERE id = ? FOR UPDATE", userId);
      if (!(await stillDue(db))) return false;
    }
    await queueDeletion(db, await accountKeys(db, userId), `account #${userId} deleted`, now());
    const who = await db.get<{ email: string }>("SELECT email FROM users WHERE id = ?", userId);
    if (who) await forgetLinkPerson(db, userId, who.email);
    if (who) await forgetAddress(db, normalEmail(who.email));
    // Its link, and old links it still held, stay reserved: the delete below cascades the old ones away.
    const t = now();
    await db.run(
      `INSERT INTO released_handles (handle, released_at, expires_at)
       SELECT handle, ?::bigint, ?::bigint FROM users WHERE id = ? UNION SELECT old_handle, ?::bigint, ?::bigint FROM handle_history WHERE user_id = ?
       ON CONFLICT (handle) DO UPDATE SET released_at = excluded.released_at, expires_at = GREATEST(released_handles.expires_at, excluded.expires_at)`,
      t, t + DELETED_HANDLE_HOLD_DAYS * 86_400_000, userId, t, t + DELETED_HANDLE_HOLD_DAYS * 86_400_000, userId,
    );
    await db.run("DELETE FROM users WHERE id = ?", userId); // cascades to everything the account owns
    return true;
  });
  if (done) await drainNow();
  return done;
}

/**
 * Rows kept under an email address rather than an account: removed when that person's account is deleted. Staff notes
 * about a partner (partner_notes) stay, as the business's own history of them (owner, 29 Oct).
 */
async function forgetAddress(db: Queryable, e: string) {
  await db.run("DELETE FROM contact_messages WHERE lower(email) = ?", e);
  await db.run("DELETE FROM waitlist WHERE lower(email) = ?", e);
  await db.run("DELETE FROM newsletter_subscribers WHERE lower(email) = ?", e);
  await db.run("DELETE FROM reopen_alerts WHERE lower(email) = ?", e);
  await db.run("DELETE FROM outbox WHERE lower(to_email) = ? AND status NOT IN ('queued', 'sending')", e);
}

/** Everything held about one email address as a sender, an account, or a person who wrote in. */
export async function dataFor(email: string) {
  const e = normalEmail(email);
  const account = await q.get<Record<string, unknown>>(
    "SELECT id, name, handle, email, plan, created_at, email_verified_at, tz, suspended_at, waitlist_joined_at, waitlist_invited_at, waitlist_source FROM users WHERE lower(email) = ?",
    e,
  );
  // The receiver's decision, and whether they deleted the track, stay out: senders are never told either.
  const sent = await q.all<Record<string, unknown>>(
    `SELECT s.name, s.email, s.created_at, u.handle AS sent_to, t.title, t.artist, t.message, t.genre, t.created_at AS sent_at
     FROM senders s JOIN users u ON u.id = s.user_id LEFT JOIN tracks t ON t.sender_id = s.id WHERE lower(s.email) = ? ORDER BY s.id, t.created_at`,
    e,
  );
  const messages = await q.all<Record<string, unknown>>("SELECT topic, message, created_at FROM contact_messages WHERE lower(email) = ? ORDER BY created_at", e);
  const emails = await q.all<Record<string, unknown>>("SELECT subject, status, created_at FROM outbox WHERE lower(to_email) = ? ORDER BY created_at", e);
  const waitlist = await q.get<Record<string, unknown>>("SELECT email, name, role, link, handle, created_at, invited_at FROM waitlist WHERE lower(email) = ?", e);
  const reopenAlerts = await q.all<Record<string, unknown>>(
    "SELECT u.handle AS link, r.created_at, r.sent_at FROM reopen_alerts r JOIN users u ON u.id = r.user_id WHERE lower(r.email) = ? ORDER BY r.created_at",
    e,
  );
  // Review Together: comments this person wrote on teammates' tracks.
  const comments = account
    ? await q.all<Record<string, unknown>>(
        "SELECT t.title AS track, c.body, c.created_at FROM track_comments c JOIN tracks t ON t.id = c.track_id WHERE c.user_id = ? ORDER BY c.created_at",
        account.id,
      )
    : [];
  // Collection share links: lists this address is on, what it opened, played or downloaded, and requests to join.
  const shareLinks = await linkDataFor(e, account ? Number(account.id) : null);
  // Account teams: teams this person is on, invites sent to this address, and replies they wrote that waited for approval.
  const teams = {
    memberOf: account
      ? await q.all<Record<string, unknown>>(
          "SELECT u.name AS account, u.handle, m.role, m.created_at AS joined_at FROM account_members m JOIN users u ON u.id = m.account_id WHERE m.user_id = ? ORDER BY m.created_at",
          account.id,
        )
      : [],
    invites: await q.all<Record<string, unknown>>(
      "SELECT u.name AS account, i.role, i.created_at, i.expires_at, i.accepted_at, i.revoked_at FROM account_invites i JOIN users u ON u.id = i.account_id WHERE i.email = ? ORDER BY i.created_at",
      e,
    ),
    heldReplies: account
      ? await q.all<Record<string, unknown>>(
          "SELECT u.name AS account, h.body, h.status, h.created_at, h.decided_at FROM held_replies h JOIN users u ON u.id = h.account_id WHERE h.author_id = ? ORDER BY h.created_at",
          account.id,
        )
      : [],
  };
  const newsletter = await q.get<Record<string, unknown>>("SELECT email, marketing, source, created_at FROM newsletter_subscribers WHERE lower(email) = ?", e);
  // Staff verification (owner, 1 Nov): each proposal about this account as its status, dates and proof file names
  // only. Staff's reasons and decision notes stay out of data copies (owner, 1 Nov).
  const verification = account
    ? await q.all<Record<string, unknown>>(
        `SELECT p.status, p.created_at, p.decided_at,
           (SELECT string_agg(f.original_name, ', ' ORDER BY f.id) FROM verification_proofs f WHERE f.proposal_id = p.id) AS proof_files
         FROM verification_proposals p WHERE p.user_id = ? ORDER BY p.created_at`,
        account.id,
      )
    : [];
  // Projects: the account's own tracks (their details; the audio files themselves aren't part of the copy).
  const projects = account
    ? await q.all<Record<string, unknown>>("SELECT title, artist, genre, original_name, size, duration, created_at FROM library_tracks WHERE user_id = ? ORDER BY created_at", account.id)
    : [];
  // Their Terms acceptances (as an account or as a sender): the proof we keep, so it's part of their copy.
  const termsAcceptances = await q.all<Record<string, unknown>>(
    "SELECT kind, email, name, version, hash, accepted_at, pdf_sent_at FROM terms_acceptances WHERE lower(email) = ? OR user_id = ? ORDER BY accepted_at",
    e,
    account ? account.id : null,
  );
  return { email: e, account, sent, messages, emails, waitlist, newsletter, reopenAlerts, comments, shareLinks, teams, verification, projects, termsAcceptances };
}

/** A desk owner's own tracks on their own desk are stored as if they had sent them: those belong to the account. */
const NOT_OWN_DESK = "s.account_id IS DISTINCT FROM s.user_id AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id AND lower(u.email) = lower(s.email))";

/**
 * Uploads this person started as a sender and hasn't finished, held ones included: those with their address, and stems
 * and artwork for the given tracks of theirs. Never an upload to a desk of their own, or a Projects one: those go with the
 * account. A record whose details can't be read is skipped.
 */
async function unfinished(db: Queryable, e: string, trackIds: number[]) {
  const rows = await db.all<{ id: string; receiver_id: number; meta: string; own_desk: boolean }>(
    `SELECT id, receiver_id, meta, EXISTS (SELECT 1 FROM users u WHERE u.id = receiver_id AND lower(u.email) = ?) AS own_desk
     FROM uploads WHERE strpos(lower(meta), ?) > 0 OR strpos(meta, '"trackId"') > 0`,
    e,
    JSON.stringify(e).slice(1, -1),
  );
  const tracks = new Set(trackIds.map(Number));
  return rows.filter((r) => {
    try {
      const m = JSON.parse(r.meta) as { kind?: string; email?: string; ownerCollectionId?: number; accountId?: number; trackId?: number };
      if (m.kind === "stem" || m.kind === "track_art") return tracks.has(Number(m.trackId));
      return !m.kind && !m.ownerCollectionId && !r.own_desk && Number(m.accountId) !== Number(r.receiver_id) && normalEmail(String(m.email ?? "")) === e;
    } catch {
      return false;
    }
  });
}

const tracksSentBy = async (db: Queryable, e: string) =>
  (await db.all<{ id: number }>(`SELECT t.id FROM tracks t JOIN senders s ON s.id = t.sender_id WHERE lower(s.email) = ? AND ${NOT_OWN_DESK}`, e)).map((x) => x.id);

/** How many uploads Erase would remove that aren't tracks yet, for the privacy page. */
export async function unfinishedUploads(email: string) {
  const e = normalEmail(email);
  return (await unfinished(q, e, await tracksSentBy(q, e))).length;
}

/**
 * Erases someone as a sender: their sender records and the tracks they sent (files and stems), the uploads they haven't
 * finished, plus their messages, waitlist and newsletter entries, reopen requests, every email to them and everything
 * tied to that email on share links. Their own desk, if they have one, and the tracks they added to it stay.
 */
export async function eraseSender(email: string) {
  const e = normalEmail(email);
  if (!e.includes("@")) throw new Error("Not an email address.");
  const { uploadFiles, ...r } = await q.tx(async (db) => {
    // Saves running now are waited for, or find their upload gone. Locked in the order saves take them (the desk, then
    // the track, then the upload), and everything is read again once locked. Only the locked desks are touched: something
    // sent to another desk meanwhile is a new send, and stays whole.
    const found = new Set((await db.all<{ user_id: number }>(`SELECT s.user_id FROM senders s WHERE lower(s.email) = ? AND ${NOT_OWN_DESK}`, e)).map((s) => Number(s.user_id)));
    for (const u of await unfinished(db, e, [])) found.add(Number(u.receiver_id));
    const desks = [...found].sort((a, b) => a - b);
    for (const id of desks) await db.get("SELECT id FROM users WHERE id = ? FOR NO KEY UPDATE", id);
    // Desk 0 doesn't exist: it keeps the list valid when there's none.
    const theirs = `lower(s.email) = ? AND s.user_id IN (0${",?".repeat(desks.length)}) AND ${NOT_OWN_DESK}`;
    const ids = (await db.all<{ id: number }>(`SELECT t.id FROM tracks t JOIN senders s ON s.id = t.sender_id WHERE ${theirs} ORDER BY t.id FOR UPDATE OF t`, e, ...desks)).map((x) => x.id);
    const uploadFiles: string[] = [];
    for (const u of await unfinished(db, e, ids)) {
      if (!found.has(Number(u.receiver_id))) continue;
      const gone = await db.get<{ file_key: string }>("DELETE FROM uploads WHERE id = ? RETURNING file_key", u.id);
      if (gone) uploadFiles.push(gone.file_key);
    }
    const files = await queueDeletion(db, [...(await trackKeys(db, ids)), ...uploadFiles], "sender erased", now());
    const gone = await db.run(`DELETE FROM senders s WHERE ${theirs}`, e, ...desks); // cascades to their tracks and stems
    await db.run("DELETE FROM contact_messages WHERE lower(email) = ?", e);
    await db.run("DELETE FROM waitlist WHERE lower(email) = ?", e);
    await db.run("DELETE FROM reopen_alerts WHERE lower(email) = ?", e);
    await db.run("DELETE FROM sender_links WHERE lower(email) = ?", e);
    // Their place, visits, plays, requests and codes on other people's share links, so no desk still sees their email.
    // An account holder's rows kept by user_id (signed-in visits) go only with the account (purgeAccount).
    await forgetLinkEmail(db, e);
    // Their emails (queued or sent) and their newsletter entry went too (Batch C, 28 Oct). The unsubscribe list
    // (email_suppressions) stays: it is what keeps us from emailing them again.
    await db.run("DELETE FROM outbox WHERE lower(to_email) = ?", e);
    await db.run("DELETE FROM newsletter_subscribers WHERE lower(email) = ?", e);
    // Terms acceptances stay: they are the proof of what was agreed, kept for possible legal claims and deleted 6 years
    // after the tick by the nightly clean-up (owner, 15 Nov; lib/retention.ts purgeTermsProof). The Privacy Policy
    // wording for this is the owner's.
    return { senders: gone.changes, files, uploads: uploadFiles.length, uploadFiles };
  });
  // An upload link still open could put a file back, so these are deleted now and again once it has expired.
  await discardFiles(uploadFiles, "sender erased", { linkLive: true });
  await drainNow();
  return r;
}

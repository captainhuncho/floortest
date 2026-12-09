/**
 * Add to review queue / Add to Prepare from a Projects track's "···" menu (board #406, owner: "yes, add both menu
 * actions"). The track stays in its project; the desk gets its own copy as a queue track, which reads "From your
 * projects". No receipt, email or notification goes to anyone, and the copy doesn't take desk room (Projects room only).
 * Anyone on the desk may (owner, A&R / Admin, Member); the library row is read as the person, so another desk finds nothing.
 */
import "server-only";
import crypto from "node:crypto";
import { asPerson, logEvent, now, q, type User } from "./db";
import { queueDeletion } from "./deletion-core";
import { digestStored, quarantined, recordStoredDigest } from "./file-digests";
import { storage } from "./storage";

export type AddTarget = "review" | "prepare";
export type AddResult = { ok: true; trackId: number; already: boolean } | { ok: false; error: string; status: number };

type LibraryRow = { id: number; title: string; artist: string; genre: string; file_key: string; original_name: string; mime: string; size: number; duration: number | null; bpm: number | null; peaks: string | null };

/** The sender line a queue track added from Projects shows, instead of the desk's own name. */
export const FROM_PROJECTS = "From your projects";

/** What Reply answers for a copy added from Projects: there is no sender to write to. */
export const NO_REPLY_FROM_PROJECTS = "This track is from your projects, so there's no one to reply to.";

/** Whether a desk track is a copy added from Projects (then nothing emails a sender about it). */
/** Whether this desk's track is a copy added from Projects. Another desk's track, or no track, answers false. */
export async function isProjectCopy(deskId: number, trackId: number | null | undefined) {
  if (!trackId) return false;
  return (await q.get<{ p: number | null }>("SELECT project_track_id AS p FROM tracks WHERE id = ? AND user_id = ?", trackId, deskId))?.p != null;
}

/** Adds per person per hour, from the app or the website: a busy afternoon of moving tracks, never a loop. */
export const ADDS_PER_HOUR = 120;

export async function addProjectTrack(desk: User, libraryTrackId: number, to: AddTarget): Promise<AddResult> {
  const t = await asPerson(desk.actor_id, () =>
    q.get<LibraryRow>(
      `SELECT id, title, artist, genre, file_key, original_name, mime, size, duration, bpm, peaks
       FROM library_tracks WHERE id = ? AND user_id = ?`,
      libraryTrackId,
      desk.id,
    ),
  );
  if (!t) return { ok: false, error: "That track isn't in your projects any more.", status: 404 };
  if (await quarantined(t.file_key)) return { ok: false, error: "That track is held for a check and can't be added right now.", status: 409 };

  // Already on the desk from this Projects track: Review is a no-op; Prepare keeps it (back into the current batch).
  // Checked here to skip the file copy, and again under the lock below, so two quick taps still make one copy.
  const existing = await liveCopy(q, desk.id, t.id);
  if (existing) {
    if (to === "prepare") await keep(desk, existing.id);
    return { ok: true, trackId: existing.id, already: true };
  }

  // The queue track gets its own copy of the audio, so deleting either one never takes the other's file.
  const ext = t.mime === "audio/mpeg" ? ".mp3" : ".wav";
  const key = `audio/${desk.id}/${crypto.randomUUID()}${ext}`;
  const store = await storage();
  await store.copy(t.file_key, key, t.mime);
  // Held for a check while it was being copied: the copy goes too, so it can't come out as a clean file.
  if (await quarantined(t.file_key)) {
    await queueDeletion(q, [key], "project track held during copy", now()).catch((d) => console.error("[project-track-actions] queueing the copy for deletion failed", d));
    return { ok: false, error: "That track is held for a check and can't be added right now.", status: 409 };
  }
  // The copy must be the same file the source was fingerprinted as, or a changed source would come out as a clean copy.
  const source = await q.get<{ sha256: string }>("SELECT sha256 FROM file_digests WHERE file_key = ?", t.file_key);
  if (source) {
    const copied = await digestStored(store, key).catch(() => null);
    if (copied?.sha256 !== source.sha256) {
      await queueDeletion(q, [key], "project track copy didn't match", now()).catch((d) => console.error("[project-track-actions] queueing the copy for deletion failed", d));
      return { ok: false, error: "That track is held for a check and can't be added right now.", status: 409 };
    }
  }
  let added: { id: number; already: boolean };
  try {
    added = await q.tx(async (db) => {
      const owner = await db.get<{ email: string; name: string; email_verified_at: number | null }>(
        "SELECT email, name, email_verified_at FROM users WHERE id = ? FOR UPDATE",
        desk.id,
      );
      if (!owner) throw new Error("desk gone");
      // Another add for the same track got here first (two taps, or the app and the website): use that copy.
      const raced = await liveCopy(db, desk.id, t.id);
      if (raced) return { id: raced.id, already: true };
      // The desk's own sender row, as its own uploads use (src/lib/intake.ts); the name it already has is kept. Linked to
      // the account and marked verified only once the owner has proved the email, as intake does.
      const proved = owner.email_verified_at != null;
      const sender = await db.get<{ id: number }>(
        `INSERT INTO senders (user_id, email, name, created_at, account_id, verified_at, links) VALUES (?,?,?,?,?,?, '[]')
         ON CONFLICT (user_id, email) DO UPDATE SET account_id = COALESCE(senders.account_id, excluded.account_id),
           verified_at = COALESCE(senders.verified_at, excluded.verified_at),
           -- Verifying a row someone made on the public form: the owner's own name, not the one typed there (as intake).
           name = CASE WHEN senders.verified_at IS NULL AND excluded.verified_at IS NOT NULL THEN excluded.name ELSE senders.name END,
           links = CASE WHEN senders.verified_at IS NULL AND excluded.verified_at IS NOT NULL THEN '[]' ELSE senders.links END
         RETURNING id`,
        desk.id,
        owner.email,
        owner.name,
        now(),
        proved ? desk.id : null,
        proved ? now() : null,
      );
      const at = now();
      const kept = to === "prepare";
      const row = await db.get<{ id: number }>(
        `INSERT INTO tracks (user_id, sender_id, token, title, artist, genre, file_key, original_name, mime, size, duration, bpm, peaks,
                             created_at, project_track_id, decision, decided_at, decided_by, decided_role)
         VALUES (?,?,NULL,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
        desk.id,
        sender!.id,
        t.title,
        t.artist ?? "",
        t.genre ?? "",
        key,
        t.original_name ?? "",
        t.mime,
        t.size,
        t.duration,
        t.bpm,
        t.peaks,
        at,
        t.id,
        kept ? "kept" : null,
        kept ? at : null,
        kept ? (desk.actor_id ?? desk.id) : null,
        kept ? (desk.role ?? "owner") : null,
      );
      const id = Number(row!.id);
      await logEvent({ user_id: desk.id, actor_id: desk.actor_id, sender_id: sender!.id, track_id: id, type: "submitted", detail: "added from your projects" }, db);
      return { id, already: false };
    });
  } catch (e) {
    // Nothing was saved: the copy just made goes too. A failure here mustn't hide the first one.
    await queueDeletion(q, [key], "project track add failed", now()).catch((d) => console.error("[project-track-actions] queueing the copy for deletion failed", d));
    throw e;
  }
  if (added.already) {
    // The file copied for this add isn't used.
    await queueDeletion(q, [key], "project track already added", now());
    if (to === "prepare") await keep(desk, added.id);
    return { ok: true, trackId: added.id, already: true };
  }
  await recordStoredDigest(key);
  return { ok: true, trackId: added.id, already: false };
}

/** The desk's live copy of this Projects track, if it has one. */
function liveCopy(db: Pick<typeof q, "get">, deskId: number, projectTrackId: number) {
  return db.get<{ id: number }>(
    "SELECT id FROM tracks WHERE user_id = ? AND project_track_id = ? AND deleted_at IS NULL AND file_key IS NOT NULL ORDER BY id DESC LIMIT 1",
    deskId,
    projectTrackId,
  );
}

/** As keeping in review (src/lib/review.ts decide): kept, into the current Prepare batch. */
async function keep(desk: User, trackId: number) {
  await q.run(
    "UPDATE tracks SET decision = 'kept', decided_at = ?, decided_by = ?, decided_role = ?, set_cleared_at = NULL, expiry_warned_at = NULL WHERE id = ? AND user_id = ?",
    now(),
    desk.actor_id ?? desk.id,
    desk.role ?? "owner",
    trackId,
    desk.id,
  );
}

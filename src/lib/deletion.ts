import "server-only";
import { now, q, type Queryable } from "./db";
import { accountKeys, drainDeletions, handOverFolderCovers, queueDeletion, STUCK_AFTER, trackKeys } from "./deletion-core";
import { recordIncident } from "./incidents";
import { storage, UPLOAD_LINK_SECONDS } from "./storage";
import { vaultDeleter } from "./vault";

export { accountKeys, queueDeletion, trackKeys };

/** Queue a track's files (audio + stems) and drop its stem rows. Call inside the same transaction that retires the track. */
export async function retireTrackFiles(db: Queryable, trackIds: number[], reason: string) {
  if (!trackIds.length) return;
  // A folder's cover stays with the folder's remaining tracks rather than going with this one.
  await handOverFolderCovers(db, trackIds);
  await queueDeletion(db, await trackKeys(db, trackIds), reason, now());
  await db.run(`DELETE FROM stems WHERE track_id IN (${trackIds.map(() => "?").join(",")})`, ...trackIds);
}

/** The given files, each once, without any a track, a project track or a stem still points at. */
async function notInUse(keys: (string | null | undefined)[]) {
  const unique = [...new Set(keys.filter((k): k is string => !!k))];
  if (!unique.length) return [];
  const marks = unique.map(() => "?").join(",");
  const used = await q.all<{ file_key: string }>(
    `SELECT file_key FROM tracks WHERE file_key IN (${marks})
     UNION ALL SELECT file_key FROM library_tracks WHERE file_key IN (${marks})
     UNION ALL SELECT file_key FROM stems WHERE file_key IN (${marks})`,
    ...unique, ...unique, ...unique,
  );
  return unique.filter((k) => !used.some((t) => t.file_key === k));
}

/**
 * Deletes files that nothing points to any more (a replaced cover, a discarded upload). Each key is queued first, then
 * deleted straight away; one that fails stays queued for the nightly retry (and an incident if it keeps failing) instead
 * of being forgotten. Call it after the row that pointed to the file has changed. A file a track, a project track or
 * a stem still points at is always kept; if that can't be checked, nothing is queued or deleted. Never throws.
 * True once every file is dealt with (deleted, queued, or kept because it's in use). False when they couldn't be checked
 * or queued: the caller keeps its own record of them, and an incident (or the server's log, when the incident can't be
 * saved either) names them for the files that have none.
 */
export async function discardFiles(keys: (string | null | undefined)[], reason: string, { linkLive = false } = {}): Promise<boolean> {
  const list = await notInUse(keys)
    .then(async (free) => {
      await queueDeletion(q, free, reason, now());
      return free;
    })
    .catch(async (e) => {
      console.error(`[deletion] couldn't discard files (${reason})`, e);
      const names = keys.filter(Boolean).join(", ");
      const told = await recordIncident("server_error", "Files couldn't be cleaned up", `${reason}: ${names}\nCheck that nothing uses it before deleting by hand.\n${e instanceof Error ? e.message : String(e)}`, "clean-up");
      if (!told) console.error("[deletion] files couldn't be cleaned up", names);
      return null;
    });
  if (!list) return false;
  // Everything below is queued already, so a failure here leaves it to the nightly retry.
  const later = (e: unknown) => console.error(`[deletion] left for the nightly retry (${reason})`, e);
  // Deletes the recovery copy too, when there is one.
  const store = await storage().then(vaultDeleter).catch(later);
  if (!store) return true;
  // A sender's upload link (15 minutes) can put a file back after it's deleted: those stay queued, due again once the
  // link has expired, so the nightly clean-up removes anything re-uploaded.
  const again = now() + UPLOAD_LINK_SECONDS * 1000 + 60_000;
  for (const key of list)
    await store
      .delete(key)
      .then(() =>
        linkLive
          ? // Put back if the nightly clean-up has just finished with it.
            q.run(
              "INSERT INTO storage_deletions (file_key, reason, created_at, not_before) VALUES (?,?,?,?) ON CONFLICT (file_key) DO UPDATE SET not_before = excluded.not_before, attempts = 0",
              key, reason.slice(0, 120), now(), again,
            )
          : q.run("DELETE FROM storage_deletions WHERE file_key = ?", key),
      )
      .catch(later);
  return true;
}

/**
 * Refuses an upload for good: its record is marked first, then its files go, then the record. The mark (long expired, not
 * held, no details, no connection address) means nothing can finish it or count it any more, whatever fails after it. If
 * the files couldn't be checked or queued, or the record couldn't be removed, the record stays and the abandoned-upload
 * sweep (retention.ts) finishes the job. If the mark itself fails, no file has been touched and this throws; it may have
 * been saved all the same, with only the answer lost.
 * True when this call ended the upload. False when its record was already gone: someone else ended it (the sender was
 * erased, another completion finished), so no one should be told anything about it here.
 */
export async function discardUpload(uploadId: string, keys: string[], reason: string, opts: { linkLive?: boolean } = {}) {
  const ended = (await q.run("UPDATE uploads SET created_at = 0, held_at = NULL, ip = '', meta = ? WHERE id = ?", ENDED_META, uploadId)).changes > 0;
  await clearEndedUpload(uploadId, keys, reason, opts);
  return ended;
}

/** What an ended upload's record keeps of its details: nothing, and a kind no completion or count matches. */
export const ENDED_META = JSON.stringify({ kind: "refused" });

/** The rest of ending an upload whose record is already marked: its files, then the record. Never throws. */
export async function clearEndedUpload(uploadId: string, keys: string[], reason: string, opts: { linkLive?: boolean } = {}) {
  if (await discardFiles(keys, reason, opts))
    await q.run("DELETE FROM uploads WHERE id = ?", uploadId).catch((e) => console.error(`[deletion] an upload's record is left for the nightly sweep (${reason})`, e));
}

/**
 * Deletes one collection: its tracks are kept, unsorted, the link moves to the oldest remaining collection if it pointed
 * here, and the artwork is queued for deletion in the same transaction (it used to stay in storage: Batch C, 28 Oct).
 */
export async function removeCollection(userId: number, collectionId: number) {
  await q.tx(async (db) => {
    const c = await db.get<{ art_key: string | null; active: number }>(
      "SELECT c.art_key, (u.active_collection_id = c.id)::int AS active FROM collections c JOIN users u ON u.id = c.user_id WHERE c.id = ? AND c.user_id = ?",
      collectionId,
      userId,
    );
    if (!c) return;
    await queueDeletion(db, [c.art_key], "collection deleted", now());
    await db.run("UPDATE tracks SET collection_id = NULL WHERE collection_id = ?", collectionId);
    await db.run("DELETE FROM collections WHERE id = ?", collectionId);
    if (Number(c.active))
      await db.run("UPDATE users SET active_collection_id = (SELECT id FROM collections WHERE user_id = ? ORDER BY created_at, id LIMIT 1) WHERE id = ?", userId, userId);
  });
  await drainNow();
}

/** Deletes what's queued, now. Anything that fails stays queued for the nightly job; repeated failures raise an incident. */
export async function drainNow(limit = 500) {
  const r = await drainDeletions(q, await vaultDeleter(await storage()), now(), limit);
  if (r.newlyStuck)
    await recordIncident(
      "server_error",
      `${r.newlyStuck} private file${r.newlyStuck === 1 ? "" : "s"} could not be deleted from storage after ${STUCK_AFTER} tries`,
      "See Admin → Storage & costs → Waiting to be deleted",
      "",
      { urgent: true },
    );
  const stuck = await q.count(`SELECT COUNT(*) AS n FROM storage_deletions WHERE attempts >= ${STUCK_AFTER}`);
  return { ...r, stuck };
}

import "server-only";
import { cleanText, metaJson, oneLine } from "./clean-text";
import { discardUpload } from "@/lib/deletion";
import { queueDeletion } from "@/lib/deletion-core";
import crypto from "node:crypto";
import { claimUpload, HELD_MAX_TRIES, holdUnscanned, IntakeError, pointAtSealed, releaseUpload, scannerAnswered, type CompleteOpts } from "./intake";
import { now, q, type Sender, type Track, type User } from "./db";
import { APP_URL, noFullLinks, sendMail, sendMailLater } from "./mail";
import { MAX_UPLOAD_BYTES } from "./plans";
import { featureOn } from "./features";
import { isProjectCopy } from "./project-track-actions";
import { recentCount, record } from "./ratelimit";
import { sealUpload, storage } from "./storage";
import { validateAudio } from "./validate";
import { scannerAwake, scanStored, SCAN_FAILED, SCAN_REFUSED, type ScanResult } from "./scan";
import { chargeScanner, senderScope } from "./scan-budget";
import { recordIncident } from "./incidents";
import { receiptToken, receiptUrl, receiptWhere } from "./receipt-token";
import { receiptLife } from "./receipt-life";

export type Stem = { id: number; track_id: number; file_key: string; name: string; mime: string; size: number; created_at: number };

/** Plenty for a full multitrack, small enough that a link can't be used as free storage. */
export const MAX_STEMS = 24;
const HOUR = 3_600_000;
const UPLOAD_TTL = 2 * HOUR;

export async function stemsFor(trackId: number) {
  return q.all<Stem>("SELECT * FROM stems WHERE track_id = ? ORDER BY name", trackId);
}

/** A track's stems by name and size only: no link and no storage key. */
export const stemNames = (trackId: number) => q.all<Pick<Stem, "name" | "size">>("SELECT name, size FROM stems WHERE track_id = ? ORDER BY name, id", trackId);

/** Whether a stored stems list is a JSON array (what the database's count needs). */
const isNameList = (raw: string | null) => {
  if (raw == null) return true;
  try {
    return Array.isArray(JSON.parse(raw));
  } catch {
    return false;
  }
};

/** What the sender's receipt lists: every stem they sent, whether or not the track is still on the desk. */
export function stemsSent(t: Pick<Track, "stems_sent">): string[] {
  try {
    const list = JSON.parse(t.stems_sent || "[]");
    return Array.isArray(list) ? list.filter((n): n is string => typeof n === "string") : [];
  } catch {
    return [];
  }
}

/** The receiver asks for stems: marks the track and emails the sender a link to their receipt. */
export async function requestStems(user: User, t: Track) {
  if (!(await featureOn("stems", user))) return;
  // A copy added from Projects (board #406) has no sender to ask; the email would reach the desk's own address.
  if (await isProjectCopy(user.id, t.id)) return;
  const s = await q.get<Sender>("SELECT * FROM senders WHERE id = ?", t.sender_id);
  if (!s || t.deleted_at) return;
  const first = !t.stems_requested_at;
  await q.run("UPDATE tracks SET stems_requested_at = ? WHERE id = ?", now(), t.id);
  if (!first) return; // one email per track, however many times the button is pressed
  const desk = noFullLinks(oneLine(user.name));
  await sendMail({
    userId: user.id,
    audience: "sender",
    to: s.email,
    secrets: [receiptToken(t)],
    subject: `${desk} asked for the stems of "${t.title}"`,
    body: [
      `${desk} liked "${oneLine(t.title)}" and asked for the stems.`,
      "",
      `Upload them here as WAV or MP3 files (one file per stem, up to ${MAX_STEMS}): ${receiptUrl(t)}`,
      "",
      "Only they can hear or download them.",
    ].join("\n"),
  });
}

/**
 * The receipt's stems request stays open after the track leaves the desk: closing it then would tell the sender the
 * track was removed (Not for me leaves after 30 days, undecided after 90). Stems sent to a removed track are checked
 * like any other, then discarded; the receipt lists them as sent.
 */
/** Stems are charged to the track's sender: the same budget as their tracks, and the email held-uploads.ts charges. */
export const stemSenderEmail = async (t: Pick<Track, "sender_id">) =>
  t.sender_id ? (await q.get<{ email: string | null }>("SELECT email FROM senders WHERE id = ?", t.sender_id))?.email : null;

/** Whether this upload is a stem started for this track: only startStemUpload makes one, and only while the receipt is open. */
const stemUploadFor = async (trackId: number, uploadId: string) =>
  !!(await q.get("SELECT 1 FROM uploads WHERE id = ? AND meta::jsonb->>'kind' = 'stem' AND (meta::jsonb->>'trackId')::bigint = ?", String(uploadId).slice(0, 64), trackId));

/** The same check by receipt token, for the complete route's proof step (src/lib/receipt-proof.ts). */
export async function stemStartedWhileOpen(token: string, uploadId: string) {
  const m = receiptWhere(token, "");
  const t = await q.get<{ id: number }>(`SELECT id FROM tracks WHERE ${m.sql}`, ...m.args);
  // The upload lookup runs for a missing track too, so an unknown token takes the same steps as a closed one.
  const found = await stemUploadFor(t?.id ?? -1, uploadId);
  return !!t && found;
}

/**
 * The track a stem is for, by its receipt token (src/lib/receipt-life.ts). A new upload (`start`) needs the receipt
 * open. One started while it was open always finishes (`complete`, from the sender or the held batch; owner, 4 Nov:
 * "the finishing rule for stems is fine"): the first stem to land ends the stems hold, and the others sent with it
 * mustn't be lost. Only startStemUpload makes stem upload rows, and only while open, so an existing row for this track
 * is the proof. Otherwise a closed receipt answers exactly as an unknown token, before any other check.
 */
type StemTrack = Pick<
  Track,
  "id" | "user_id" | "sender_id" | "title" | "artist" | "created_at" | "played_out_at" | "deleted_at" | "stems_requested_at" | "stems_sent"
>;

async function trackForStems(token: string, step: "start" | "complete", uploadId?: string) {
  const m = receiptWhere(token, "");
  const t = await q.get<StemTrack>(
    `SELECT id, user_id, sender_id, title, artist, created_at, played_out_at, deleted_at, stems_requested_at, stems_sent FROM tracks WHERE ${m.sql}`,
    ...m.args,
  );
  const life = t ? receiptLife(t) : "closed";
  // Looked up for every completion, a missing track included, so a closed and an unknown token take the same steps.
  const finishing = step === "complete" && (await stemUploadFor(t?.id ?? -1, uploadId ?? ""));
  if (!t || (life === "closed" && !finishing)) throw new IntakeError("This track is no longer available.", 404);
  if (!t.stems_requested_at) throw new IntakeError("Stems weren't requested for this track.", 403);
  if (step === "start" && life !== "open") throw new IntakeError("This receipt doesn't take stems any more.", 403);
  const plan = (await q.get<{ plan: string }>("SELECT plan FROM users WHERE id = ? AND suspended_at IS NULL", t.user_id))?.plan;
  // A switched-off receiver (suspended or deleted) takes no stems (Safety, 15 Nov).
  if (!plan) throw new IntakeError("This track is no longer available.", 404);
  if (!(await featureOn("stems", { id: t.user_id, plan }))) throw new IntakeError("Not found", 404);
  return t;
}

/** Step 1 of a stem upload, from the sender's receipt page. The bytes go straight to storage. */
export async function startStemUpload(token: string, fileName: string, size: number, ip: string) {
  const t = await trackForStems(token, "start");
  const ext = fileName.toLowerCase().match(/\.(wav|mp3)$/)?.[0];
  if (!ext) throw new IntakeError("Stems must be WAV or MP3 files.", 400);
  if (!Number.isSafeInteger(size) || size <= 0) throw new IntakeError("Choose a WAV or MP3 file.", 400);
  if (size > MAX_UPLOAD_BYTES) throw new IntakeError("That stem is over 250 MB. Send an MP3 or a smaller WAV.", 413);
  // Stems still uploading count too, so starting many before finishing any can't get past the cap.
  const open = await q.count("SELECT COUNT(*) AS n FROM uploads WHERE receiver_id = ? AND created_at > ? AND meta::jsonb->>'kind' = 'stem' AND (meta::jsonb->>'trackId')::bigint = ?", t.user_id, now() - UPLOAD_TTL, t.id);
  if (stemsSent(t).length + open >= MAX_STEMS) throw new IntakeError(`That's the maximum of ${MAX_STEMS} stems for this track.`, 409);
  if ((await recentCount("stem_ip", `${t.id}:${ip}`, HOUR)) >= MAX_STEMS * 2) throw new IntakeError("Too many uploads. Try again in an hour.", 429);
  await record("stem_ip", `${t.id}:${ip}`);

  const id = crypto.randomBytes(24).toString("base64url");
  const key = `stems/${t.user_id}/${t.id}/${crypto.randomUUID()}${ext}`;
  const name = cleanText(fileName.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " "), 150);
  await q.run(
    "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)",
    id,
    t.user_id,
    key,
    ext,
    size,
    metaJson({ kind: "stem", trackId: t.id, name }),
    ip,
    now(),
  );
  const target = await (await storage()).uploadTarget(key, ext === ".wav" ? "audio/wav" : "audio/mpeg", size);
  return { uploadId: id, target };
}

/** Step 2: the stem is in storage. Check it's the right size and real audio, then attach it to the track. */
/**
 * `from`: "request" (the sender's own request: a sleeping scanner isn't woken, the stem is held for the next batch) or
 * "batch" (the held-uploads job, src/lib/held-uploads.ts, which has woken the scanner and waits for it, up to
 * `scanDeadlineMs` when given).
 */
export async function completeStemUpload(token: string, uploadId: string, opts: CompleteOpts = {}) {
  const t = await trackForStems(token, "complete", uploadId);
  // Claimed first: of two completes sent at the same moment, only one goes on.
  const up = await claimUpload<{ id: string; file_key: string; size: number; meta: string; held_at: number | null; held_tries: number }>(
    uploadId,
    t.user_id,
    "id, file_key, size, meta, held_at, held_tries",
  );
  const meta = JSON.parse(up.meta) as { kind?: string; trackId?: number; name?: string };
  if (meta?.kind !== "stem" || meta.trackId !== t.id) {
    await releaseUpload(up.id);
    throw new IntakeError("This upload took too long and expired. Upload the stem again.", 410);
  }
  const store = await storage();
  let fileKey = up.file_key;
  const discard = async () => {
    if (await discardUpload(up.id, [fileKey, up.file_key], "stem upload discarded", { linkLive: true })) opts.onEnded?.();
  };
  if (!(await store.head(up.file_key))) {
    await releaseUpload(up.id);
    throw new IntakeError("The file didn't finish uploading. Check your signal and upload it again.", 400);
  }
  // Checked and kept as a sealed copy the sender's upload link can't overwrite. A held stem is sealed already.
  if (up.held_at == null) {
    fileKey = await sealUpload(store, up.file_key);
    // If we crash before the track is saved, the abandoned-upload clean-up still finds (and deletes) the sealed copy.
    await pointAtSealed(up.id, up.file_key, fileKey).catch(async (e) => {
      await releaseUpload(up.id);
      throw e;
    });
  }
  const head = await store.head(fileKey);
  if (!head || head.size !== up.size) {
    await discard();
    throw new IntakeError("The file that arrived doesn't match the one you chose, so it wasn't saved. Upload it again.", 400);
  }
  const check = await validateAudio({ size: head.size, read: (s, e) => store.read(fileKey, s, e) });
  if (!check.ok) {
    await discard();
    throw new IntakeError(check.reason, 415);
  }
  // Virus check on our own scanner (off until SCAN_URL is set); nothing flagged or unchecked reaches the desk. A sleeping
  // scanner isn't woken for one stem: it's held and the next batch (every 15 minutes) checks it, as for tracks.
  const from = opts.from ?? "request";
  const asleep = from === "request" && (await scannerAwake()) === false;
  // Charged to the scanner's daily budget first, as for tracks (src/lib/scan-budget.ts): over it, the stem is held.
  const charge = asleep ? null : await chargeScanner(senderScope(await stemSenderEmail(t), t.user_id));
  const scan: ScanResult = asleep
    ? { verdict: "unavailable", error: "scanner asleep" }
    : charge && !charge.ok
      ? { verdict: "unavailable", error: "scanner budget spent" }
      : await scanStored(fileKey, from === "request" ? { deadlineMs: 45_000 } : opts.scanDeadlineMs ? { deadlineMs: opts.scanDeadlineMs } : {});
  if (scannerAnswered(scan)) opts.onScanned?.();
  if (scan.verdict === "infected") {
    await discard();
    await recordIncident("upload_rejected", "Virus check flagged an upload", `${scan.signature} · receiver #${t.user_id}`, "stem upload");
    throw new IntakeError(SCAN_REFUSED, 422);
  }
  if (scan.verdict === "unavailable") {
    // A stem the running scanner couldn't check counts a try; after HELD_MAX_TRIES it's refused, as for tracks.
    if (scan.file && Number(up.held_tries ?? 0) + 1 >= HELD_MAX_TRIES) {
      await discard();
      await recordIncident("upload_failed", "The virus check kept failing on one stem upload; it was refused", `${scan.error} · receiver #${t.user_id}`, "stem upload");
      throw new IntakeError(SCAN_FAILED, 400);
    }
    // Held, not refused: the sealed stem stays with its upload and is attached only after the batch's check passes.
    const held = await holdUnscanned(up.id, charge, scan, asleep);
    if (held.reason !== "budget" && held.reason !== "budget_all" && !asleep) await recordIncident("upload_failed", "Virus check unavailable; a stem upload is held for the next batch", scan.error, "stem upload");
    throw held;
  }
  const name = meta.name || "Stem";
  // Counted and added in one statement, so the cap holds however many finish at once.
  const sent = (db: Pick<typeof q, "get"> = q) =>
    db.get(
      `UPDATE tracks SET stems_sent = (COALESCE(stems_sent, '[]')::jsonb || to_jsonb(?::text))::text
       WHERE id = ? AND jsonb_array_length(COALESCE(stems_sent, '[]')::jsonb) < ? RETURNING id`,
      name,
      t.id,
      MAX_STEMS,
    );
  const full = () => new IntakeError(`That's the maximum of ${MAX_STEMS} stems for this track.`, 409);
  // A list that isn't a JSON array (a bad write) reads as nothing sent (stemsSent), and is reset here so the count
  // below can't fail on it (Safety, 4 Nov).
  if (!isNameList(t.stems_sent)) await q.run("UPDATE tracks SET stems_sent = '[]' WHERE id = ? AND stems_sent IS NOT DISTINCT FROM ?", t.id, t.stems_sent);
  if (t.deleted_at) {
    // The same database work as for a live track; the files are queued for removal, not deleted inside this request,
    // so neither the answer nor its timing tells the sender of the delete.
    await queueDeletion(q, [fileKey, up.file_key], "stem for a deleted track", now());
    await q.run("DELETE FROM uploads WHERE id = ?", up.id);
    if (!(await sent())) throw full();
    return { name, size: head.size };
  }
  const previous = (await q.get<{ at: number | null }>("SELECT MAX(created_at) AS at FROM stems WHERE track_id = ?", t.id))?.at ?? null;
  let stem: Stem;
  try {
    stem = await q.tx(async (db) => {
      if (!(await sent(db))) throw full();
      if (!(await db.run("DELETE FROM uploads WHERE id = ?", up.id)).changes) throw new IntakeError("This file was already saved.", 409);
      return (await db.get<Stem>(
        "INSERT INTO stems (track_id, file_key, name, mime, size, created_at) VALUES (?,?,?,?,?,?) RETURNING *",
        t.id,
        fileKey,
        name,
        check.kind === "wav" ? "audio/wav" : "audio/mpeg",
        head.size,
        now(),
      ))!;
    });
  } catch (e) {
    // Only a refusal (cap reached, already saved) discards the stem; any other failure keeps it for the sender's retry.
    if (e instanceof IntakeError) await discard();
    else await releaseUpload(up.id).catch((err) => console.error("[stems] couldn't release an upload claim", err));
    throw e;
  }

  // One email per batch: only when nothing else arrived for this track in the last half hour.
  if (!previous || now() - previous > HOUR / 2) {
    const r = await q.get<{ email: string; name: string }>("SELECT email, name FROM users WHERE id = ?", t.user_id);
    // Queued and sent after the answer, so a live track's completion takes no longer than a deleted one's (Safety, 4 Nov).
    if (r)
      await sendMailLater({
        userId: t.user_id,
        audience: "receiver",
        to: r.email,
        subject: `Stems are arriving for "${t.title}"`,
        body: `${oneLine(t.artist)} is uploading the stems you asked for.\n\nThey'll be on the track here: ${APP_URL}/dashboard?view=queue&s=all&t=${t.id}`,
      });
  }
  return stem;
}

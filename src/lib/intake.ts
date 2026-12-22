/** Intake: checks before a sender can send, the two-step upload, and confirming a sender's email. */
import { cleanText, metaJson } from "./clean-text";
import { pendingTermsPdf } from "./terms-record";
import { SHARING_TERMS_VERSION } from "./legal";
import { clearEndedUpload, discardFiles, discardUpload, ENDED_META } from "@/lib/deletion";
import { queueDeletion } from "./deletion-core";
import "server-only";
import { emailTemplate, fillEmail } from "./email-copy";
import { after } from "next/server";
import { switchOn } from "./switches";
import { sharingTermsWording } from "./legal-sharing";
import { agreesToCurrentTerms } from "./terms-record";
import crypto from "node:crypto";
import { logEvent, now, q, USER_COLUMNS, type Collection, type Queryable, type Sender, type Track, type User } from "./db";
import { noLinks, APP_URL, deliverLater, queueMail } from "./mail";
import { alertIfFull, notifyNewSubmission } from "./notify";
import { holdForSend, receiptDetails, receiptTemplates, type SendGroup } from "./send-receipts";
import { ACCEPTED_EXT, MAX_BATCH_TRACKS, MAX_RELEASE_TRACKS, MAX_UPLOAD_BYTES, RATE_PER_EMAIL_PER_DAY, RATE_PER_IP_PER_HOUR } from "./plans";
import { folderLimit } from "./plan-store";
import { allow, recentCount, record } from "./ratelimit";
import { sealUpload, storage } from "./storage";
import { validateAudio } from "./validate";
import { scannerAwake, scanStored, SCAN_FAILED, SCAN_REFUSED, type ScanResult } from "./scan";
import { chargeScanner, refundScanner, senderScope, type ScanCharge } from "./scan-budget";
import { recordIncident } from "./incidents";
import { recordStoredDigest } from "./file-digests";
import { activeCollection, capacity, isClosed, isFull, isPaused, linkNotOpenYet, NOT_OPEN_YET, pausedMessage, rewardReferral } from "./desk";
import { normalEmail } from "./email-normal";
import { newReceiptToken, receiptToken, receiptUrl, storeReceiptToken } from "./receipt-token";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** How long a sender has between authorising an upload and completing it. */
export const UPLOAD_TTL = 2 * HOUR;

/** A refusal we can show the sender. Messages stay neutral so spammers learn little. */
/**
 * The file is stored and checked except for the virus scan, which runs in the next batch (src/lib/held-uploads.ts):
 * the scanner was asleep or couldn't be reached. Nothing reaches the desk until it passes; the routes answer 202.
 */
export const UPLOAD_HELD =
  "Preparing… It reaches the desk once it's added, and your receipt follows by email.";
/** A sender over their daily virus-check guard (src/lib/scan-budget.ts): it waits for tomorrow's; the message names no day or time (owner, 13 Dec). */
export const UPLOAD_HELD_BUDGET =
  "Preparing… You've sent a lot of files today, so this one is added later. It reaches the desk once it's added, and your receipt follows by email.";
/**
 * Why it's held: "scanner" (asleep, down or too slow: the rest of a batch waits too), "file" (the scanner is up but
 * couldn't check this file: tried again, up to HELD_MAX_TRIES), or "budget" / "budget_all" (this sender's or everyone's
 * daily scanner budget is spent, src/lib/scan-budget.ts: it waits for the next day's).
 */
export type HoldReason = "scanner" | "file" | "budget" | "budget_all";
export class UploadHeld extends Error {
  /**
   * `answered`: a scanner hold where the scanner did answer for this file, without a verdict (backed off; the batch goes
   * on). `stop`: the scanner itself is failing, so the batch stops this run even so.
   */
  constructor(
    readonly reason: HoldReason = "scanner",
    readonly answered = false,
    readonly stop = false,
  ) {
    super(reason === "budget" || reason === "budget_all" ? UPLOAD_HELD_BUDGET : UPLOAD_HELD);
  }
}

/**
 * How long a held upload waits before the sender is told it wasn't sent. Not for one held because the scanner is
 * unavailable (uploads.held_reason "scanner"): the owner's rule (8 Dec) is that an upload is never refused because the
 * scanner is down; it stays sealed, out of sight, and is rescanned every batch until a scan passes or fails for real.
 * A row held before held_reason existed (null) counts as a scanner hold.
 */
export const HELD_TTL = 24 * HOUR;
/**
 * The hard limit for every hold (owner, 8 Dec): one still sealed this long after its upload started (uploads.created_at,
 * which nothing changes, so switching between a scanner, budget or file hold can't push it back) is refused and its file
 * deleted, like any other hold that runs out.
 */
export const HELD_SCANNER_MAX = 30 * DAY;
const HELD_RUNS_OUT = "created_at < ? OR (COALESCE(held_reason, 'scanner') <> 'scanner' AND held_at < ?)";
/**
 * SQL: a held upload that has run out. Bind heldCutoffs(now): any hold whose upload started more than HELD_SCANNER_MAX
 * ago, or a budget or file hold held past HELD_TTL (a scanner hold, or one from before held_reason, has no daily clock).
 */
export const HELD_EXPIRED = `held_at IS NOT NULL AND (${HELD_RUNS_OUT})`;
/** SQL: a held upload that hasn't run out, with the same binds. The exact opposite of HELD_EXPIRED. */
export const HELD_LIVE = `held_at IS NOT NULL AND NOT (${HELD_RUNS_OUT})`;
/** The binds for HELD_EXPIRED and HELD_LIVE, in order. */
export const heldCutoffs = (t: number) => [t - HELD_SCANNER_MAX, t - HELD_TTL] as const;

/** After this many answers without a verdict for one held upload, the admins are told (receiver id only). */
export const HELD_MISSES_ALERT = 5;

/**
 * Marks an upload held, with why. HELD_TTL counts from the first hold; an upload leaving a scanner hold (the scanner is
 * back, but now this sender's budget is spent) starts the clock again, so a long outage doesn't use up its day. A try
 * counts only when the running scanner failed on this file. `analysis` null keeps what's stored. The claim is let go.
 * `asleep`: held only because the scanner sleeps, so an earlier budget or file reason (and its clock) is kept.
 * `answered`: the scanner answered for this file without a verdict; counted in held_misses for the batch's backoff.
 * False when the record is gone (the sender was erased during the scan): nothing is held.
 */
export async function holdUpload(uploadId: string, reason: HoldReason, analysis: Analysis | null = null, { asleep = false, answered = false } = {}) {
  const heldAt = reason === "scanner" ? "COALESCE(held_at, ?)" : "CASE WHEN held_at IS NULL OR COALESCE(held_reason, 'scanner') = 'scanner' THEN ? ELSE held_at END";
  const heldReason = reason === "scanner" && asleep ? "CASE WHEN held_reason IS NOT NULL AND held_reason <> 'scanner' THEN held_reason ELSE ? END" : "?";
  const row = await q.get<{ receiver_id: number; held_misses: number | null }>(
    `UPDATE uploads SET held_at = ${heldAt}, held_reason = ${heldReason}, held_analysis = COALESCE(?, held_analysis), held_tries = held_tries + ?,
       held_misses = COALESCE(held_misses, 0) + ?, claimed_at = NULL WHERE id = ? RETURNING receiver_id, held_misses`,
    now(),
    reason,
    analysis ? JSON.stringify(analysis) : null,
    reason === "file" ? 1 : 0,
    answered ? 1 : 0,
    uploadId,
  );
  if (answered && Number(row?.held_misses ?? 0) === HELD_MISSES_ALERT + 1)
    await recordIncident("upload_failed", `The virus scanner has answered without a verdict more than ${HELD_MISSES_ALERT} times for one held upload`, `receiver #${row!.receiver_id}`, "held uploads");
  return !!row;
}

/** Why a scan that didn't answer holds the upload: everyone's or this sender's budget, this one file, or the scanner. */
export const holdReason = (charge: ScanCharge | null, file: boolean | undefined): HoldReason =>
  charge && !charge.ok ? (charge.scope === "all" ? "budget_all" : "budget") : file ? "file" : "scanner";

/**
 * Holds an upload whose scan gave no verdict, and hands back the scan's charge when the scanner gave no usable answer
 * (src/lib/scan-budget.ts). The hold is written first: a failed refund never leaves the upload unheld. Returns the
 * UploadHeld for the caller to throw (after its own incident). Throws UnknownUpload when the record is gone: whoever
 * removed it queued its file too.
 */
export async function holdUnscanned(uploadId: string, charge: ScanCharge | null, scan: Extract<ScanResult, { verdict: "unavailable" }>, asleep: boolean, analysis: Analysis | null = null) {
  const reason = holdReason(charge, scan.file);
  const answered = reason === "scanner" && scan.answered === true;
  const held = await holdUpload(uploadId, reason, analysis, { asleep, answered });
  if (reason === "scanner") await refundScanner(charge).catch((e) => console.error("[intake] couldn't hand back a scanner charge", e));
  if (!held) throw new UnknownUpload();
  return new UploadHeld(reason, answered, answered && scan.stop === true);
}
/** How many times a running scanner may fail to check one file before it's refused (uploads.held_tries). */
export const HELD_MAX_TRIES = 3;
/** Longest an upload's own request waits for an awake scanner before holding the file instead. */
const REQUEST_SCAN_MS = 45_000;

export class IntakeError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}

/** "Pause all uploads" is on. A new upload is refused with this; one that's finishing is held instead (finishClaimed). */
class UploadsPaused extends IntakeError {
  constructor() {
    super("FloorTest is paused for maintenance, so nothing was sent. Try again in a little while.", 503);
  }
}

/** Link-level rules: paused, closed, full. */
async function checkOpen(receiver: User, db: Queryable = q) {
  if (await switchOn("uploads_paused", db)) throw new UploadsPaused();
  if (linkNotOpenYet(receiver)) throw new IntakeError(NOT_OPEN_YET(receiver.name), 403);
  if (isPaused(receiver)) throw new IntakeError(pausedMessage(receiver));
  const active = await activeCollection(receiver, db);
  if (isFull(active)) throw new IntakeError(`This callout is full. ${receiver.name} isn't accepting tracks for it right now.`);
  if (isClosed(active)) throw new IntakeError(`This callout closed. ${receiver.name} isn't accepting tracks right now.`);
  if ((await capacity(receiver, db)).full) throw new IntakeError(`${receiver.name} isn't accepting new tracks right now.`);
}

/** Blocked across every link by FloorTest, by exact address or by domain. */
export async function platformBlocked(email: string) {
  const e = normalEmail(email);
  const domain = e.split("@")[1] || "";
  return !!(await q.get("SELECT 1 FROM platform_blocks WHERE (kind = 'email' AND value = ?) OR (kind = 'domain' AND value = ?)", e, domain));
}

/** Every rule a submission must pass before we hand out an upload URL. */
export async function checkIntake(receiver: User, email: string, ip: string, countsAsSend = true) {
  await checkOpen(receiver);
  if (await platformBlocked(email)) throw new IntakeError("This address can't send tracks on FloorTest.", 403);
  if (await q.get("SELECT 1 FROM senders WHERE user_id = ? AND email = ? AND blocked_at IS NOT NULL", receiver.id, email))
    throw new IntakeError(`${receiver.name} isn't accepting tracks from this address.`, 403);
  // Each attempt takes a slot (even if the upload is later abandoned), counted race-safely. Later tracks of a release don't.
  if (!countsAsSend) return;
  if (!(await allow("upload_ip", `${receiver.id}:${ip}`, RATE_PER_IP_PER_HOUR, HOUR)))
    throw new IntakeError("Too many uploads from this connection. Try again in an hour.", 429);
  if (!(await allow("upload_email", `${receiver.id}:${email}`, RATE_PER_EMAIL_PER_DAY, DAY)))
    throw new IntakeError(`You've sent ${RATE_PER_EMAIL_PER_DAY} tracks to ${receiver.name} today. Try again tomorrow.`, 429);
}

export type SubmissionMeta = {
  name: string;
  email: string;
  title: string;
  artist: string;
  message: string;
  releaseStatus: string;
  /** The sender's AI declaration: none, partial or full. */
  aiUse: string;
  /** Sender's profile links as JSON (already checked); "[]" keeps what they gave before. */
  senderLinks?: string;
  mixStatus: string;
  genre: string;
  originalName: string;
  /** Set when a signed-in FloorTest user sends from their account (their email is already confirmed). */
  accountId?: number;
  /** The email is proven: a code from this browser, or a signed-in account with a confirmed email. */
  emailConfirmed?: boolean;
  /** Send folders: tracks uploaded together share this id. */
  /** Part of a release sent together; the first track's details create it. */
  release?: { id: string; title: string; artist: string; kind: "ep" | "album" };
  /** Up to MAX_BATCH_TRACKS tracks sent together (not a folder): one send, MAX_UPLOAD_BYTES between them. */
  batch?: string;
  /** How many tracks the sender's browser is sending in this batch or release: they share one receipt email. */
  sendSize?: number;
  trackNo?: number | null;
  musicalKey?: string;
  isrc?: string;
  /** The sender lets the receiver play the track in DJ sets, live and on broadcasts. */
  setsOk?: boolean;
  /** Owner upload: the collection owner added this file to their own collection (no link rules, no emails). */
  ownerCollectionId?: number;
};

/** Most files an owner can add to their own collections in an hour. */
export const OWNER_UPLOADS_PER_HOUR = 60;

/**
 * Owner upload, step 1: the signed-in owner adds a file to one of their own collections (promos that came by email, a
 * USB stick…). Only the owner, only their own collection, checked here and again at step 2. The link rules (paused,
 * closed, callout cap) don't apply; the desk's capacity does. Everyone else sends through the owner's link.
 */
export async function startOwnerUpload(owner: User, collectionId: number, d: { fileName: string; size: number; title: string; artist: string; genre: string; rights: boolean; replaces?: unknown }) {
  const c = await q.get<Collection>("SELECT * FROM collections WHERE id = ? AND user_id = ?", collectionId, owner.id);
  if (!c) throw new IntakeError("Not found", 404);
  const ext = d.fileName.toLowerCase().match(/\.(wav|mp3)$/)?.[0];
  if (!ext || !ACCEPTED_EXT.includes(ext)) throw new IntakeError("Only WAV and MP3 files are accepted.", 400);
  if (!Number.isSafeInteger(d.size) || d.size <= 0) throw new IntakeError("Choose a WAV or MP3 file.", 400);
  if (d.size > MAX_UPLOAD_BYTES) throw new IntakeError("That file is over 250 MB. Send an MP3 or a smaller WAV.", 413);
  if (!d.rights) throw new IntakeError("Confirm you're allowed to keep this file on FloorTest.", 400);
  if (!cleanText(d.title, 200)) throw new IntakeError("Add a track title.", 400);
  // Ended before the two checks below, so a refusal there leaves the old upload ended and its file gone. The owner still
  // has the file and no track is lost.
  await clearReplaced(await endReplaced(q, owner.id, d.replaces, "collection"));
  if (await slotsTaken(owner)) throw new IntakeError("Your desk is full. Clear some tracks or upgrade to add more.", 409);
  if (!(await allow("owner_upload", String(owner.id), OWNER_UPLOADS_PER_HOUR, HOUR))) throw new IntakeError("Too many uploads. Try again in an hour.", 429);
  // The desk's own sender entry, linked and marked verified once the owner's email is confirmed (as project-track-actions.ts).
  const confirmed = owner.email_verified_at != null;
  const meta: SubmissionMeta = {
    name: owner.name,
    email: owner.email.toLowerCase(),
    title: cleanText(d.title, 200),
    artist: cleanText(d.artist, 200),
    message: "",
    releaseStatus: "",
    aiUse: "",
    mixStatus: "",
    genre: cleanText(d.genre, 60),
    originalName: cleanText(d.fileName, 255),
    ...(confirmed ? { accountId: owner.id } : {}),
    emailConfirmed: confirmed,
    ownerCollectionId: c.id,
  };
  const id = crypto.randomBytes(24).toString("base64url");
  const key = `audio/${owner.id}/${crypto.randomUUID()}${ext}`;
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)", id, owner.id, key, ext, d.size, metaJson(meta), "owner", now());
  const target = await (await storage()).uploadTarget(key, ext === ".wav" ? "audio/wav" : "audio/mpeg", d.size);
  return { uploadId: id, target };
}

/**
 * Whether the desk's tracks plus its uploads still in progress (started in the last UPLOAD_TTL, or held for their virus
 * check) fill its capacity. Each open upload holds a slot, so bytes PUT for starts that are never finished can't pile up
 * past what the desk could receive. `except` is the start being checked. Track artwork and stems don't take a slot.
 */
async function slotsTaken(receiver: User, except = "") {
  const c = await capacity(receiver);
  const open = await q.count(
    "SELECT COUNT(*) AS n FROM uploads WHERE receiver_id = ? AND id <> ? AND meta::jsonb->>'kind' IS NULL AND (created_at > ? OR held_at IS NOT NULL)",
    receiver.id,
    except,
    now() - UPLOAD_TTL,
  );
  return c.used + open >= c.limit;
}

/** The stored id of a release: the browser's id under this desk, so no other desk can reach the same row. */
const deskReleaseId = (receiverId: number, id: string) => `${receiverId}-${id}`;

/** Starts again a send may make without counting as another send, for each track it can hold (Safety, 20 Dec). */
export const FREE_RESTARTS_PER_TRACK = 3;

/**
 * Whether a start that ended an earlier upload counts as a new send. Not while that upload had passed the send limits in
 * this same batch or release, up to a fixed number; every one after that counts.
 * Call with the group's lock held, so starts sent at once can't share a free one.
 */
async function restartCounts(db: Queryable, receiverId: number, group: string | null, old: Replaced, tracks: number) {
  if (!group || !old.checked_at || groupOf(JSON.parse(old.meta) as SubmissionMeta) !== group) return true;
  const key = `${receiverId}:${group}`;
  if (Number(await recentCount("upload_restart", key, DAY, db)) >= tracks * FREE_RESTARTS_PER_TRACK) return true;
  await record("upload_restart", key, db);
  return false;
}

/** Tracks sent together: one release (a folder) or one batch; null for a track on its own. */
const groupOf = (meta: SubmissionMeta) => (meta.release ? `release:${meta.release.id}` : meta.batch ? `batch:${meta.batch}` : null);

/**
 * Step 1 of a submission: check the rules, then authorise a direct upload to storage.
 * The file never passes through the app server. `replaces`: the cut-off upload this one starts again (endReplaced).
 */
export async function startUpload(receiver: User, input: SubmissionMeta, size: number, ip: string, replaces?: unknown) {
  // A release id comes from the sender's browser. It is scoped to this desk, so two desks never share a release row.
  const meta = input.release ? { ...input, release: { ...input.release, id: deskReleaseId(receiver.id, input.release.id) } } : input;
  const ext = meta.originalName.toLowerCase().match(/\.(wav|mp3)$/)?.[0];
  if (!ext || !ACCEPTED_EXT.includes(ext)) throw new IntakeError("Only WAV and MP3 files are accepted.", 400);
  if (!Number.isSafeInteger(size) || size <= 0) throw new IntakeError("Choose a WAV or MP3 file.", 400);
  if (size > MAX_UPLOAD_BYTES) throw new IntakeError("That file is over 250 MB. Send an MP3 or a smaller WAV.", 413);
  const id = crypto.randomBytes(24).toString("base64url");
  const key = `audio/${receiver.id}/${crypto.randomUUID()}${ext}`;
  // Tracks of one release or batch start one at a time (a lock on that group), so each sees the true count and size:
  // starts sent at the same moment can't all get past the caps or all skip the send limits as "not the first".
  const group = groupOf(meta);
  // Only this group's counts and the reservation happen under the lock; the rules that use other queries run after it,
  // and a reservation refused by them is removed.
  const { firstOfRelease, old } = await q.tx(async (db) => {
    if (group) await db.get("SELECT pg_advisory_xact_lock(hashtext(?))", `${receiver.id}:${group}`);
    // Ended before the counts, so the same track doesn't count twice. A refusal in this transaction undoes it. One after
    // it (checkIntake, slotsTaken) doesn't: the old upload stays ended and its file goes. The sender still has the file
    // and no track is lost.
    const old = await endReplaced(db, receiver.id, replaces, "send", meta.email);
    // A release counts as one send: only its first track takes a rate-limit slot, and it holds at most MAX_RELEASE_TRACKS.
    let firstOfRelease = true;
    if (meta.release) {
      const inRelease =
        Number((await db.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM tracks WHERE user_id = ? AND release_id = ?", receiver.id, meta.release.id))?.n ?? 0) +
        Number((await db.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM uploads WHERE receiver_id = ? AND meta::jsonb->'release'->>'id' = ?", receiver.id, meta.release.id))?.n ?? 0);
      // Only the sender who started a release can add to it, including before its first track is saved.
      const owner = await db.get<{ email: string }>("SELECT s.email FROM releases r JOIN senders s ON s.id = r.sender_id WHERE r.id = ? AND r.user_id = ?", meta.release.id, receiver.id);
      const otherOpen = await db.get("SELECT 1 FROM uploads WHERE receiver_id = ? AND meta::jsonb->'release'->>'id' = ? AND meta::jsonb->>'email' <> ? LIMIT 1", receiver.id, meta.release.id, meta.email);
      if ((owner && owner.email !== meta.email) || otherOpen) throw new IntakeError("That release belongs to someone else.", 403);
      if (inRelease >= MAX_RELEASE_TRACKS) throw new IntakeError(`A release can have up to ${MAX_RELEASE_TRACKS} tracks.`, 413);
      const cap = await folderLimit(receiver.plan, db);
      const releaseBytes =
        Number((await db.get<{ n: number }>("SELECT COALESCE(SUM(size), 0) AS n FROM tracks WHERE user_id = ? AND release_id = ?", receiver.id, meta.release.id))?.n ?? 0) +
        Number((await db.get<{ n: number }>("SELECT COALESCE(SUM(size), 0) AS n FROM uploads WHERE receiver_id = ? AND meta::jsonb->'release'->>'id' = ?", receiver.id, meta.release.id))?.n ?? 0);
      if (!cap) throw new IntakeError(`${receiver.name} can't receive folders. Send up to 3 tracks at a time.`, 403);
      if (releaseBytes + size > cap) throw new IntakeError(`This folder is over ${Math.round(cap / 1073741824)} GB, the most ${receiver.name} can receive in one folder.`, 413);
      // The first is the one that passed the send limits: a start still being checked (or refused) doesn't count.
      firstOfRelease =
        Number((await db.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM tracks WHERE user_id = ? AND release_id = ?", receiver.id, meta.release.id))?.n ?? 0) +
          Number((await db.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM uploads WHERE receiver_id = ? AND meta::jsonb->'release'->>'id' = ? AND checked_at IS NOT NULL", receiver.id, meta.release.id))?.n ?? 0) ===
        0;
    } else if (meta.batch) {
      const sum = async (sql: string) => (await db.get<{ n: number; b: number }>(sql, receiver.id, meta.batch))!;
      const done = await sum("SELECT COUNT(*)::int AS n, COALESCE(SUM(size), 0)::bigint AS b FROM tracks WHERE user_id = ? AND batch_id = ?");
      const open = await sum("SELECT COUNT(*)::int AS n, COALESCE(SUM(size), 0)::bigint AS b FROM uploads WHERE receiver_id = ? AND meta::jsonb->>'batch' = ?");
      // Only the sender who started a batch can add to it, including before its first track is saved.
      const owner = await db.get<{ email: string }>("SELECT s.email FROM tracks t JOIN senders s ON s.id = t.sender_id WHERE t.user_id = ? AND t.batch_id = ? LIMIT 1", receiver.id, meta.batch);
      const otherOpen = await db.get("SELECT 1 FROM uploads WHERE receiver_id = ? AND meta::jsonb->>'batch' = ? AND meta::jsonb->>'email' <> ? LIMIT 1", receiver.id, meta.batch, meta.email);
      if ((owner && owner.email !== meta.email) || otherOpen) throw new IntakeError("That send belongs to someone else.", 403);
      if (Number(done.n) + Number(open.n) >= MAX_BATCH_TRACKS) throw new IntakeError(`Up to ${MAX_BATCH_TRACKS} tracks at a time.`, 413);
      if (Number(done.b) + Number(open.b) + size > MAX_UPLOAD_BYTES) throw new IntakeError("These tracks add up to more than 250 MB.", 413);
      const passed = await sum("SELECT COUNT(*)::int AS n, 0::bigint AS b FROM uploads WHERE receiver_id = ? AND meta::jsonb->>'batch' = ? AND checked_at IS NOT NULL");
      firstOfRelease = Number(done.n) + Number(passed.n) === 0;
    }
    // Every restart goes through here, also one that wouldn't have counted by the rules above: each takes a free one or
    // counts. Don't add "&& firstOfRelease".
    if (old) firstOfRelease = await restartCounts(db, receiver.id, group, old, meta.release ? MAX_RELEASE_TRACKS : MAX_BATCH_TRACKS);
    await db.run(
      "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)",
      id,
      receiver.id,
      key,
      ext,
      size,
      metaJson(meta),
      ip,
      now(),
    );
    return { firstOfRelease, old };
  });
  await clearReplaced(old);
  try {
    await checkIntake(receiver, meta.email, ip, firstOfRelease);
    if (await slotsTaken(receiver, id)) throw new IntakeError(`${receiver.name} isn't accepting new tracks right now.`);
  } catch (e) {
    await q.run("DELETE FROM uploads WHERE id = ?", id);
    throw e;
  }
  await q.run("UPDATE uploads SET checked_at = ? WHERE id = ?", now(), id);
  const target = await (await storage()).uploadTarget(key, ext === ".wav" ? "audio/wav" : "audio/mpeg", size);
  return { uploadId: id, target };
}

type Upload = { id: string; receiver_id: number; file_key: string; ext: string; size: number; meta: string; created_at: number; held_at: number | null; held_tries: number };

/** Another completion is working on this upload right now (the sender's retry, or the held-uploads batch). */
export const BEING_SAVED = "This file is already being saved.";

/** How long a completion holds its claim on an upload; after that (a crash mid-way) a retry can take it again. */
export const CLAIM_MS = 10 * 60_000;

/**
 * Claims an upload for one completion, in one statement: of two completes sent at the same moment, only one gets it.
 * Throws if it expired, is finished, or another completion is working on it.
 */
export async function claimUpload<T>(uploadId: string, receiverId: number, cols = "*") {
  const t = now();
  const up = await q.get<T>(
    `UPDATE uploads SET claimed_at = ? WHERE id = ? AND receiver_id = ? AND (created_at > ? OR (${HELD_LIVE})) AND (claimed_at IS NULL OR claimed_at < ?) RETURNING ${cols}`,
    t,
    uploadId,
    receiverId,
    t - UPLOAD_TTL,
    ...heldCutoffs(t),
    t - CLAIM_MS,
  );
  if (up) return up;
  const row = await q.get<{ live: boolean }>(`SELECT (created_at > ? OR (${HELD_LIVE})) AS live FROM uploads WHERE id = ? AND receiver_id = ?`, t - UPLOAD_TTL, ...heldCutoffs(t), uploadId, receiverId);
  if (row?.live) throw new IntakeError(BEING_SAVED, 409);
  throw row ? new IntakeError(UPLOAD_EXPIRED, 410) : new UnknownUpload();
}

/** An upload id exactly as a start makes it: 24 random bytes. */
const FULL_UPLOAD_ID = /^[\w-]{32}$/;
/** Which start an upload came from. */
const STARTED_AS = {
  library: "meta::jsonb->>'kind' = 'library'",
  collection: "meta::jsonb->>'kind' IS NULL AND meta::jsonb->>'ownerCollectionId' IS NOT NULL",
  send: "meta::jsonb->>'kind' IS NULL AND meta::jsonb->>'ownerCollectionId' IS NULL",
} as const;
type Replaced = { id: string; file_key: string; checked_at: number | null; meta: string };

/**
 * Ends the cut-off upload a new start names in `replaces`, so it stops holding a place (it did for up to UPLOAD_TTL). One
 * statement holds every condition and gives back the file it ended: same desk, same kind of start, same sender for a
 * send, and not held, over, or being saved right now. Null when it ended nothing: no file may be touched then, and the
 * start goes on exactly as without it. Call clearReplaced with the result once its transaction is saved.
 */
export async function endReplaced(db: Queryable, deskId: number, replaces: unknown, kind: keyof typeof STARTED_AS, email?: string) {
  if (typeof replaces !== "string" || !FULL_UPLOAD_ID.test(replaces)) return null;
  const t = now();
  const row = await db.get<Replaced>(
    `WITH old AS (SELECT id, file_key, checked_at, meta FROM uploads WHERE id = ? AND receiver_id = ? AND ${STARTED_AS[kind]}${kind === "send" ? " AND meta::jsonb->>'email' = ?" : ""}
       AND created_at > ? AND held_at IS NULL AND (claimed_at IS NULL OR claimed_at < ?) FOR UPDATE)
     UPDATE uploads u SET created_at = 0, ip = '', meta = ? FROM old WHERE u.id = old.id RETURNING old.id, old.file_key, old.checked_at, old.meta`,
    ...[replaces, deskId, ...(kind === "send" ? [email ?? ""] : []), t - UPLOAD_TTL, t - CLAIM_MS, ENDED_META],
  );
  return row ?? null;
}

/** Clears what endReplaced ended: its file now, and again once its upload link has run out, then its record. */
export const clearReplaced = async (old: Replaced | null) => {
  if (old) await clearEndedUpload(old.id, [old.file_key], "upload started again", { linkLive: true });
};

const UPLOAD_EXPIRED = "This upload took too long and expired, so nothing was sent. Send the track again.";

/** The id matches no upload on this desk: the sender reads the same answer as for one that expired. */
export class UnknownUpload extends IntakeError {
  constructor() {
    super(UPLOAD_EXPIRED, 410);
  }
}

/** What an upload id can look like (startUpload makes 32 of these characters). */
export const UPLOAD_ID = /^[\w-]{1,64}$/;

/** The fingerprint of an upload id kept on the track it made (tracks.upload_ref), never the id itself. */
const uploadRef = (uploadId: string) => crypto.createHash("sha256").update(`upload:${uploadId}`).digest("base64url");

/** Lets go of a claim when the file simply isn't there yet, so the sender's retry works. */
export const releaseUpload = (uploadId: string) => q.run("UPDATE uploads SET claimed_at = NULL WHERE id = ?", uploadId);

/**
 * Points an upload at its sealed copy and queues the original for deletion in one step, then deletes the original.
 * A crash before that step leaves the upload as it was (the retry seals again); after it, the original is already queued
 * for the nightly clean-up. Never the other way round: the upload must never point at a deleted file.
 * If the step fails, nothing may point at the sealed copy, and it isn't deleted here: the step can have been saved with
 * only its answer lost. An incident names it instead, or the server's log when the incident can't be saved either.
 * If the record is gone (the sender was erased meanwhile), both files are queued and deleted, and this throws UnknownUpload.
 */
export async function pointAtSealed(uploadId: string, original: string, sealed: string) {
  const gone = await q.tx(async (db) => {
    const { changes } = await db.run("UPDATE uploads SET file_key = ? WHERE id = ?", sealed, uploadId);
    await queueDeletion(db, changes ? [original] : [original, sealed], "upload sealed", now());
    return !changes;
  }).catch(async (e) => {
    const told = await recordIncident("server_error", "A sealed upload may have no record", `${sealed}\n${e instanceof Error ? e.message : String(e)}`, "clean-up");
    if (!told) console.error("[intake] a sealed upload may have no record", sealed);
    throw e;
  });
  await discardFiles(gone ? [original, sealed] : [original], "upload sealed", { linkLive: true });
  if (gone) throw new UnknownUpload();
}

/**
 * Step 2: the browser has uploaded the file. Verify it's really there, the right size, and real
 * audio, then create the track and tell everyone.
 */
export type Analysis = { duration: number | null; bpm: number | null; peaks: number[] | null };

/**
 * The track an upload already made, if any (looked up by the upload's fingerprint), with its receipt token opened from
 * the sealed copy, so a retried completion answers with the same receipt link as the first.
 */
export async function trackForUpload(receiverId: number, uploadId: string) {
  const t = await q.get<Track>("SELECT * FROM tracks WHERE upload_ref = ? AND user_id = ? AND created_at > ?", uploadRef(uploadId), receiverId, now() - UPLOAD_TTL);
  return t ? { ...t, token: receiptToken(t) } : undefined;
}

/**
 * A completion failed and looking for its track failed too, so nobody can say whether it was saved. Not an IntakeError:
 * nothing was refused, and the held-uploads job must keep the file. `cause` is the first failure.
 */
export class SaveUnknown extends Error {
  constructor(cause: unknown) {
    super("We couldn't check whether your track arrived. Look for its Delivered email before you send it again.", { cause });
  }
}

/**
 * `onScanned`: called once the scanner has given a real answer for the file (a verdict, or that it can't check it).
 * `onEnded`: called when the completion itself refused the upload and ended its record, so its sender can be told.
 */
export type CompleteOpts = { from?: "request" | "batch"; scanDeadlineMs?: number; onScanned?: () => void; onEnded?: () => void };

/** A real answer from the scanner about this file: a verdict, or that it can't check it. */
export const scannerAnswered = (scan: ScanResult) => scan.verdict === "clean" || scan.verdict === "infected" || (scan.verdict === "unavailable" && scan.file === true);

/**
 * `from`: "request" (the sender's own request: a sleeping scanner isn't woken, the file is held for the next batch) or
 * "batch" (the held-uploads job, which has woken the scanner and waits up to 150 s for it, or `scanDeadlineMs` if less).
 */
export async function completeUpload(receiver: User, uploadId: string, analysis: Analysis, opts: CompleteOpts = {}) {
  if (!UPLOAD_ID.test(uploadId)) throw new UnknownUpload();
  try {
    return await completeOnce(receiver, uploadId, analysis, opts);
  } catch (e) {
    if (e instanceof UploadHeld || (e instanceof IntakeError && e.status !== 410)) throw e;
    // "Expired" or an unexpected failure: the track may be saved all the same (another ask just made it, or only the
    // answer was lost), so look before saying nothing was sent.
    const made = await trackForUpload(receiver.id, uploadId).catch((err) => {
      console.error("[intake] couldn't look for an upload's track", err);
      throw new SaveUnknown(e);
    });
    if (!made) throw e;
    if (!(e instanceof IntakeError)) console.error("[intake] a completion failed after its track was saved", e);
    return made;
  }
}

async function completeOnce(receiver: User, uploadId: string, analysis: Analysis, opts: CompleteOpts) {
  // Once per upload (Codex review, phase B item 2): if the response to a finished completion was lost and the browser
  // asks again, it gets the same track back, with no second track and no second "Delivered" email. The upload id is a
  // secret the sender's browser holds, so only its fingerprint is kept on the track.
  const made = await trackForUpload(receiver.id, uploadId);
  if (made) return made;
  const up = await claimUpload<Upload>(uploadId, receiver.id);
  // A stem or a Projects upload has its own completion (stems.ts, library.ts): never finished here as a desk track.
  if ((JSON.parse(up.meta) as { kind?: string }).kind) {
    await releaseUpload(up.id);
    throw new IntakeError("This upload took too long and expired. Upload the track again.", 410);
  }
  try {
    return await finishClaimed(receiver, up, uploadRef(uploadId), analysis, opts);
  } catch (e) {
    // A refusal or a hold has already dealt with the file and the claim. Anything else (the database dropped, storage
    // timed out) keeps the file and lets go of the claim, so the sender's retry or the next batch can finish it. If even
    // that fails, the claim runs out by itself after CLAIM_MS.
    if (!(e instanceof IntakeError || e instanceof UploadHeld))
      await releaseUpload(up.id).catch((err) => console.error("[intake] couldn't release an upload claim", err));
    throw e;
  }
}

async function finishClaimed(receiver: User, up: Upload, ref: string, analysis: Analysis, opts: CompleteOpts) {
  const store = await storage();
  const sharing = await switchOn("sharing");
  let fileKey = up.file_key;
  const discard = async () => {
    if (await discardUpload(up.id, [fileKey, up.file_key], "upload discarded", { linkLive: true })) opts.onEnded?.();
  };

  if (!(await store.head(up.file_key))) {
    await releaseUpload(up.id);
    throw new IntakeError("The file didn't finish uploading. Check your signal and send it again.", 400);
  }
  // From here on the sender's upload link can't touch the file: everything below checks and keeps the sealed copy. A
  // held upload was sealed before it was held: sealing it again on every batch try would only pile up copies.
  if (up.held_at == null) {
    fileKey = await sealUpload(store, up.file_key);
    // If we crash before the track is saved, the abandoned-upload clean-up still finds (and deletes) the sealed copy.
    await pointAtSealed(up.id, up.file_key, fileKey);
  }
  const head = await store.head(fileKey);
  if (!head || head.size !== up.size || head.size > MAX_UPLOAD_BYTES) {
    await discard();
    throw new IntakeError("The file that arrived doesn't match the one you chose, so it wasn't saved. Send it again.", 400);
  }
  const check = await validateAudio({ size: head.size, read: (s, e) => store.read(fileKey, s, e) });
  if (!check.ok) {
    await discard();
    throw new IntakeError(check.reason, 415);
  }
  // "Pause all uploads" never refuses a good file that has already arrived: it's held until the switch is off, as while
  // the scanner sleeps (an earlier hold keeps its reason). Only here or later: by now the file is sealed and checked.
  const holdForPause = async () => {
    return (await holdUpload(up.id, "scanner", analysis, { asleep: true })) ? new UploadHeld() : new UnknownUpload();
  };
  const meta = JSON.parse(up.meta) as SubmissionMeta;
  // Before the scan, so a pause costs none. The owner's own uploads aren't stopped by the switch.
  if (!meta.ownerCollectionId && (await switchOn("uploads_paused", q))) throw await holdForPause();
  // Virus check on our own scanner (off until SCAN_URL is set); nothing flagged or unchecked reaches the desk. A sleeping
  // scanner isn't woken for one file: the upload is held and the next batch (every 15 minutes) checks it.
  const from = opts.from ?? "request";
  const asleep = from === "request" && (await scannerAwake()) === false;
  // Every scan keeps the billed scanner running: it's charged to the day's budget first, or the upload is held for the
  // next day's (src/lib/scan-budget.ts). Never accepted unscanned either way.
  const charge = asleep ? null : await chargeScanner(senderScope(meta.email, receiver.id));
  const scan: ScanResult = asleep
    ? { verdict: "unavailable", error: "scanner asleep" }
    : charge && !charge.ok
      ? { verdict: "unavailable", error: "scanner budget spent" }
      : await scanStored(fileKey, from === "request" ? { deadlineMs: REQUEST_SCAN_MS } : opts.scanDeadlineMs ? { deadlineMs: opts.scanDeadlineMs } : {});
  if (scannerAnswered(scan)) opts.onScanned?.();
  if (scan.verdict === "infected") {
    await discard();
    await recordIncident("upload_rejected", "Virus check flagged an upload", `${scan.signature} · receiver #${receiver.id}`, "upload");
    throw new IntakeError(SCAN_REFUSED, 422);
  }
  if (scan.verdict === "unavailable") {
    // A file the running scanner couldn't check counts a try; after HELD_MAX_TRIES it's refused, not held for a day.
    if (scan.file && Number(up.held_tries ?? 0) + 1 >= HELD_MAX_TRIES) {
      await discard();
      await recordIncident("upload_failed", "The virus check kept failing on one upload; it was refused", `${scan.error} · receiver #${receiver.id}`, "upload");
      throw new IntakeError(SCAN_FAILED, 400);
    }
    // Held, not refused: the sealed file stays with its upload, so nobody sends it twice, and nothing reaches the desk
    // until the batch's check passes. The claim is let go so the batch can take it.
    const held = await holdUnscanned(up.id, charge, scan, asleep, analysis);
    // Asleep is the normal case and a spent budget has its own incident; anything else (down, too slow, misconfigured)
    // is worth a look.
    if (held.reason !== "budget" && held.reason !== "budget_all" && !asleep) await recordIncident("upload_failed", "Virus check unavailable; an upload is held for the next batch", scan.error, "upload");
    throw held;
  }

  // A sender's track is shareable only while the Terms carry the sharing wording and this sender accepted that exact
  // text (owner, 12 Dec 2026: an earlier acceptance isn't asked again, so it doesn't agree to sharing). The send form
  // shows the sharing line only to them. The receiver's own uploads stay shareable while the switch is on.
  const senderSharing =
    !meta.ownerCollectionId && (await sharingTermsWording()) && (await agreesToCurrentTerms(meta.accountId ? { userId: meta.accountId } : { email: meta.email }));
  // The sender's "Delivered" email is written in the same transaction as their track (Codex review, phase B item 4):
  // its wording is loaded first, so the transaction only fills it in.
  const delivered = meta.ownerCollectionId ? null : await emailTemplate("delivered");
  // A track sent with others waits for them: the send gets one email each way (src/lib/send-receipts.ts).
  const group: SendGroup | null =
    meta.ownerCollectionId || (meta.sendSize ?? 1) < 2
      ? null
      : meta.release
        ? { userId: receiver.id, column: "release_id", id: meta.release.id }
        : meta.batch
          ? { userId: receiver.id, column: "batch_id", id: meta.batch }
          : null;
  const together = group ? await receiptTemplates() : null;
  let result: { track: Track; sender: Sender; collection: Collection | undefined; mailIds: number[] };
  try {
    result = await q.tx(async (db) => {
      // Serialise concurrent completions for this receiver so capacity can't be overshot.
      const fresh = await db.get<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ? FOR UPDATE`, receiver.id);
      if (!fresh) throw new IntakeError("No one has this link any more, so nothing was sent.", 404);
      if (meta.ownerCollectionId) {
        // Owner upload: only into their own collection, and only while the desk has room.
        if (!(await db.get("SELECT 1 FROM collections WHERE id = ? AND user_id = ?", meta.ownerCollectionId, fresh.id))) throw new IntakeError("Not found", 404);
        if ((await capacity(fresh, db)).full) throw new IntakeError("Your desk is full. Clear some tracks or upgrade to add more.", 409);
      } else await checkOpen(fresh, db);
      const sender = (await db.get<Sender>(
        `INSERT INTO senders (user_id, email, name, created_at, account_id, verified_at, links) VALUES (?,?,?,?,?,?,?)
         -- Name and links change only on a send whose email is proven.
         ON CONFLICT (user_id, email) DO UPDATE SET name = CASE WHEN excluded.verified_at IS NOT NULL THEN excluded.name ELSE senders.name END,
           links = CASE WHEN excluded.verified_at IS NOT NULL AND excluded.links <> '[]' THEN excluded.links ELSE senders.links END,
           -- Only a proven send links the sender history to an account (an unconfirmed one could claim someone's email).
           account_id = CASE WHEN excluded.verified_at IS NOT NULL THEN COALESCE(excluded.account_id, senders.account_id) ELSE senders.account_id END,
           verified_at = COALESCE(senders.verified_at, excluded.verified_at)
         RETURNING *`,
        fresh.id,
        meta.email,
        meta.name,
        now(),
        meta.accountId ?? null,
        meta.emailConfirmed ? now() : null,
        meta.senderLinks ?? "[]",
      ))!;
      const collection = meta.ownerCollectionId
        ? await db.get<Collection>("SELECT * FROM collections WHERE id = ? AND user_id = ?", meta.ownerCollectionId, fresh.id)
        : await activeCollection(fresh, db);
      // A capped callout: checked here, under the receiver's row lock, so two sends can't both take the last slot.
      // (The owner's own uploads don't count against their callout's cap.)
      if (collection?.max_tracks && !meta.ownerCollectionId) {
        const received = Number((await db.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM tracks WHERE collection_id = ? AND deleted_at IS NULL", collection.id))?.n ?? 0);
        if (received >= collection.max_tracks) throw new IntakeError(`“${collection.name}” is full. ${fresh.name} isn't taking more tracks for it.`, 409);
        if (received + 1 >= collection.max_tracks) await db.run("UPDATE collections SET full_at = ? WHERE id = ? AND full_at IS NULL", now(), collection.id);
      }
      if (meta.release)
        await db.run(
          "INSERT INTO releases (id, user_id, sender_id, title, artist, kind, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING",
          meta.release.id, fresh.id, sender.id, meta.release.title, meta.release.artist, meta.release.kind, now(),
        );
      // The receipt token: only its hash and sealed copy are stored (src/lib/receipt-token.ts); the plain token stays in
      // memory for this response and the emails written now.
      const receiptKey = newReceiptToken();
      const track = (await db.get<Track>(
        `INSERT INTO tracks (user_id, collection_id, sender_id, token, title, artist, message, release_status, mix_status, genre,
                             file_key, original_name, mime, size, duration, bpm, peaks, created_at, share_ok, release_id, sets_ok, ai_use, track_no, musical_key, isrc, batch_id, share_terms, upload_ref)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`,
        fresh.id,
        collection?.id ?? null,
        sender.id,
        null,
        meta.title,
        meta.artist,
        meta.message,
        meta.releaseStatus,
        meta.mixStatus,
        meta.genre,
        fileKey,
        meta.originalName,
        check.kind === "wav" ? "audio/wav" : "audio/mpeg", // from the file's contents, not its name
        head.size,
        analysis.duration,
        analysis.bpm,
        analysis.peaks ? JSON.stringify(analysis.peaks) : null,
        now(),
        sharing && collection?.allow_sharing && (meta.ownerCollectionId || senderSharing) ? 1 : 0,
        meta.release?.id ?? null,
        meta.setsOk ? 1 : 0,
        meta.aiUse || null, // owner uploads carry no sender AI declaration
        meta.trackNo ?? null,
        meta.musicalKey ?? "",
        meta.isrc ?? "",
        meta.batch ?? null,
        // The wording the sender agreed to (the send form shows it while the collection allows sharing and the Terms carry it).
        sharing && collection?.allow_sharing ? (meta.ownerCollectionId ? "owner" : senderSharing ? SHARING_TERMS_VERSION : null) : null,
        ref,
      ))!;
      await storeReceiptToken(db, track.id, receiptKey);
      track.token = receiptKey;
      // Possible duplicate: the same file (byte size and length) already on this desk, or the same
      // sender re-sending the same title. Flagged for the receiver, never blocked.
      const dup = await db.get<{ id: number }>(
        `SELECT id FROM tracks WHERE user_id = ? AND id <> ? AND deleted_at IS NULL
           AND ((size = ? AND (duration IS NULL OR ?::double precision IS NULL OR abs(duration - ?) < 0.5))
             OR (sender_id = ? AND lower(title) = lower(?)))
         ORDER BY created_at LIMIT 1`,
        fresh.id,
        track.id,
        head.size,
        analysis.duration,
        analysis.duration,
        sender.id,
        meta.title,
      );
      if (dup) {
        await db.run("UPDATE tracks SET duplicate_of = ? WHERE id = ?", dup.id, track.id);
        track.duplicate_of = dup.id;
      }
      await logEvent({ user_id: fresh.id, sender_id: sender.id, track_id: track.id, type: "submitted", detail: `${meta.ownerCollectionId ? "added by you " : ""}${collection ? `into ${collection.name}` : ""}`.trim() }, db);
      // Single use: if the upload is already gone, this completion made nothing (the transaction is undone).
      if (!(await db.run("DELETE FROM uploads WHERE id = ?", up.id)).changes) throw new IntakeError("This file was already saved.", 409);
      // Everything the sender typed is shown without links: this email goes to whatever address they entered.
      const vars = {
        sender: noLinks(sender.name),
        receiver: fresh.name,
        title: noLinks(track.title),
        artist: noLinks(track.artist),
        for_collection: collection ? ` for ${collection.name}` : "",
        receipt_url: receiptUrl(track),
        sent_url: `${APP_URL}/sent`,
      };
      // One of several in a send: its emails go with the rest of the send's (straight away if it's the last one).
      if (group && together) return { track, sender, collection, mailIds: await holdForSend(db, group, track.id, meta.sendSize!, together) };
      const mailIds = delivered
        ? [
            await queueMail(
              {
                userId: fresh.id,
                to: sender.email,
                secrets: [receiptKey],
                subject: fillEmail(delivered.subject, vars).replace(/\s+/g, " "),
                body: fillEmail(delivered.body, vars),
                details: receiptDetails([track], fresh.name, collection?.name),
                termsPdf: await pendingTermsPdf(sender.email, db),
              },
              db,
            ),
          ]
        : [];
      return { track, sender, collection, mailIds };
    });
  } catch (e) {
    // Switched on since the look above: the transaction is undone, so the upload is still there to hold.
    if (e instanceof UploadsPaused) throw await holdForPause();
    // Only a refusal (desk full, closed, already saved) discards the file; any other failure keeps it (see completeUpload).
    if (e instanceof IntakeError) await discard();
    throw e;
  }

  const { track, sender, mailIds } = result;
  // The owner added it themselves: no "Delivered" email to themselves, no new-track alert, no referral reward.
  if (meta.ownerCollectionId) return track;
  for (const id of mailIds) deliverLater(id);
  // The track is saved: everything else happens after the sender's response, and one failure can't block the others.
  const afterSave = async () => {
    const results = await Promise.allSettled([
      // A track of a send of several is in its send's one "New tracks" email instead.
      group ? null : notifyNewSubmission(receiver.id, track.id),
      capacity(receiver).then((c) => alertIfFull(receiver.id, c)),
      rewardReferral(receiver.id, sender.email),
      // The sealed file, read back from our own storage (src/lib/file-digests.ts); anything missed is done nightly.
      recordStoredDigest(track.file_key!),
    ]);
    for (const r of results) if (r.status === "rejected") console.error("[intake] after-save step failed", r.reason);
  };
  // After the response; outside a request (scripts, tests) straight away, as deliverLater does.
  try {
    after(afterSave);
  } catch {
    await afterSave();
  }
  return track;
}

/* ───────────────────────── Signals ───────────────────────── */

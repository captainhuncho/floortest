import "server-only";
import { appTrackId } from "./app-track-id";
import { body, fail, json } from "./api-v1";
import { completeLibraryUpload, getFolder, isLibraryMeta, libraryForUpload, startLibraryUpload } from "./library";
import { IntakeError, UploadHeld } from "./intake";
import { claim, handBack } from "./ratelimit";
import { MAX_UPLOAD_BYTES } from "./plans";
import { readAnalysis } from "./submission";
import { now, q, type User } from "./db";

/**
 * Adding music to a project from the app (board #442): shared checks for the start and complete routes. The upload
 * itself is the website's own code (startLibraryUpload / completeLibraryUpload in library.ts), so the rules, storage
 * path, sealing, audio check, virus scan and hold path are one implementation.
 */

export const HOUR = 3_600_000;
/** Starts per person per hour in the app, on top of the desk's shared owner_upload limit (LIBRARY_UPLOADS_PER_HOUR). */
export const APP_UPLOAD_STARTS_PER_HOUR = 30;
/** Completions per person per hour; each can wake the paid scanner, whose own budget caps the spend. */
export const APP_UPLOAD_DONES_PER_HOUR = 60;

/** Only the owner working their own desk adds music: a member on a team desk, or anyone acting for another desk, doesn't. */
export const ownsDesk = (u: Pick<User, "role" | "id" | "actor_id">) => u.role === "owner" && u.id === u.actor_id;

/**
 * Fails closed: anything that isn't the owner on their own desk (a member mapped onto a team desk, should the app ever
 * do that) gets a 403. Null when the person may add music.
 */
export const notOwner = (u: Pick<User, "role" | "id" | "actor_id">) => (ownsDesk(u) ? null : fail("Only the account owner can add music here.", 403));

/**
 * The project in the path: "none" (no project, null), the person's own project's id, or undefined for anything else.
 * A project that is gone or isn't theirs is undefined, the same as one that never existed.
 */
export async function projectFrom(u: User, raw: string): Promise<number | null | undefined> {
  if (raw === "none") return null;
  const id = appTrackId(raw);
  if (!id || !(await getFolder(u, id))) return undefined;
  return id;
}

export const notFound = () => fail("Not found", 404);

/** A 429 with Retry-After: seconds until the oldest event in the window leaves it, at least 1. */
export async function tooMany(bucket: string, key: string, windowMs: number, message = "Too many uploads. Try again later.") {
  const r = await q.get<{ at: number | null }>("SELECT MIN(created_at) AS at FROM rate_events WHERE bucket = ? AND key = ? AND created_at > ?", bucket, key, now() - windowMs);
  const secs = r?.at ? Math.max(1, Math.ceil((Number(r.at) + windowMs - now()) / 1000)) : Math.ceil(windowMs / 1000);
  const res = fail(message, 429, { retryAfter: secs });
  res.headers.set("Retry-After", String(secs));
  return res;
}

/** The type the app says the file is, if any, must agree with the file name's extension. */
export function typeMatches(fileName: string, type: unknown) {
  if (type === undefined || type === null || type === "") return true;
  if (typeof type !== "string") return false;
  const ext = fileName.toLowerCase().match(/\.(wav|mp3)$/)?.[1];
  if (ext === "wav") return type === "audio/wav" || type === "audio/x-wav" || type === "audio/wave";
  if (ext === "mp3") return type === "audio/mpeg" || type === "audio/mp3";
  return false;
}

/**
 * Text from the app as plain text: control characters (C0, DEL, C1), line and paragraph separators (U+2028/9), every
 * format character (\p{Cf}: soft hyphen, zero-width, word joiner, bidi overrides such as U+202A–U+202E and
 * U+2066–U+2069, U+FEFF) and lone surrogates (\p{Cs}) removed, so nothing reaches the database that Postgres refuses
 * (NUL) or that shows reversed. Capped at `max` UTF-16 units without cutting inside a pair, so the library's own
 * length limits (which count units) never split an emoji. Titles also lose / and \.
 */
export function cleanText(raw: unknown, max: number) {
  const text = (typeof raw === "string" ? raw : "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]|\p{Cf}|\p{Cs}/gu, "").trim();
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out.trim();
}
export const cleanTitle = (raw: string) => cleanText(raw.replace(/[/\\]/g, ""), 200);

/** The title: the one sent, or the file name without its extension, cleaned either way. */
export const titleFor = (sent: unknown, fileName: string) =>
  (typeof sent === "string" && cleanTitle(sent)) || cleanTitle(fileName.replace(/\.(wav|mp3)$/i, ""));

/**
 * The project a Projects upload of this desk was started for; undefined when there's no such upload for this desk, or
 * it isn't a Projects upload (a sender's upload to this desk is never claimed or released through here).
 */
export async function uploadProject(deskId: number, uploadId: string): Promise<number | null | undefined> {
  const row = await q.get<{ meta: string }>("SELECT meta FROM uploads WHERE id = ? AND receiver_id = ?", uploadId, deskId);
  if (!row) return undefined;
  let meta: { kind?: string; folderId?: number | null } | null;
  try {
    meta = JSON.parse(row.meta) as typeof meta;
  } catch {
    return undefined;
  }
  if (!meta || typeof meta !== "object" || !isLibraryMeta(meta)) return undefined;
  return meta.folderId == null ? null : Number(meta.folderId);
}

/** The track the app gets back: named columns only. */
export async function trackView(deskId: number, id: number) {
  const t = await q.get<{ id: number; title: string; duration: number | null }>("SELECT id, title, duration FROM library_tracks WHERE id = ? AND user_id = ?", id, deskId);
  return t ? { id: Number(t.id), title: t.title, durationSec: t.duration == null ? null : Math.round(Number(t.duration)), status: "ready" as const } : null;
}

/** One answer for an upload that isn't this desk's, isn't a Projects upload, or doesn't exist (as claimUpload words it). */
const GONE = "This upload took too long and expired. Upload the track again.";
/** The same words whatever held it: the app never learns the scanner's state. */
const HELD = "Received. We're checking it for viruses. It shows in the project as soon as it passes.";
/** Over the day's virus-check guard (src/lib/scan-budget.ts): it waits for tomorrow's check, and says so. */
const HELD_BUDGET = "Received. You've uploaded a lot of files today, so this one waits for tomorrow's virus check. It shows in the project as soon as it passes.";

/** Step 1, after the route's sign-in (appUserAgreed): see POST /api/v1/projects/:id/uploads. */
export async function appUploadStart(u: User, req: Request, rawId: string) {
  const refused = notOwner(u);
  if (refused) return refused;
  // The project first: a wrong one costs no upload slot and writes nothing.
  const project = await projectFrom(u, rawId);
  if (project === undefined) return notFound();
  const b = await body(req);
  const fileName = cleanText(b.fileName, 255);
  if (!typeMatches(fileName, b.type)) return fail("Only WAV and MP3 files are accepted.", 400);
  // The website's own refusals, checked before any slot is spent, so junk requests can't lock the owner out.
  // A number only: "1000", true or [1000] are refused, not coerced.
  const size = typeof b.size === "number" ? b.size : NaN;
  const title = titleFor(b.title, fileName);
  if (!/\.(wav|mp3)$/i.test(fileName)) return fail("Only WAV and MP3 files are accepted.", 400);
  if (!Number.isSafeInteger(size) || size <= 0) return fail("Choose a WAV or MP3 file.", 400);
  if (size > MAX_UPLOAD_BYTES) return fail("That file is over 250 MB. Upload an MP3 or a smaller WAV.", 413);
  if (!title) return fail("Add a track title.", 400);
  const slot = await claim("app_project_upload", String(u.actor_id), APP_UPLOAD_STARTS_PER_HOUR, HOUR);
  if (slot === null) return tooMany("app_project_upload", String(u.actor_id), HOUR);
  try {
    const r = await startLibraryUpload(u, {
      fileName,
      size,
      title,
      artist: cleanText(b.artist, 200),
      genre: cleanText(b.genre, 60),
      folderId: project,
    });
    return json({ uploadId: r.uploadId, target: { url: r.target.url, method: "PUT", headers: r.target.headers } });
  } catch (e) {
    // A refusal spends nothing: the app slot goes back here; the desk's owner_upload slot is handed back by
    // startLibraryUpload itself, only when it took one (never for a refusal before it, such as a project deleted in a race).
    if (e instanceof IntakeError && e.status < 500) await handBack(slot);
    // The desk's shared limit with the website (owner_upload, keyed on the desk).
    if (e instanceof IntakeError && e.status === 429) return tooMany("owner_upload", String(u.id), HOUR, e.message);
    if (e instanceof IntakeError) return fail(e.message, e.status);
    console.error("[v1:project-upload:start]", e);
    return fail("Couldn't start the upload. Nothing was saved. Try again.", 500);
  }
}

/** Step 2, after the route's sign-in (appUserAgreed): see POST /api/v1/projects/:id/uploads/complete. */
export async function appUploadComplete(u: User, req: Request, rawId: string) {
  const refused = notOwner(u);
  if (refused) return refused;
  const b = await body(req);
  const uploadId = typeof b.uploadId === "string" ? b.uploadId.slice(0, 64) : "";
  // Intended: a finished upload answers its own track whatever project is in the path now (it may have been deleted
  // since, and the app may retry with "none"). Only this desk's own uploads are found, so this reveals nothing.
  const made = uploadId ? await libraryForUpload(u.id, uploadId) : undefined;
  if (made) return json({ track: await trackView(u.id, Number(made.id)) });
  // Not yet made: it must be this desk's Projects upload, started for this project. Anything else gets one answer,
  // and costs no slot.
  const started = uploadId ? await uploadProject(u.id, uploadId) : undefined;
  // Its project was deleted (or isn't this desk's) since the start: the file is saved anyway, in no project, and the
  // answer says so (projectGone) whatever project is in the path, so a retry never reads as a failed upload.
  const projectGone = typeof started === "number" && !(await getFolder(u, started));
  if (!projectGone) {
    const project = await projectFrom(u, rawId);
    if (project === undefined) return notFound();
    if (started === undefined) return fail(GONE, 410);
    if (started !== project) return notFound();
  }
  const slot = await claim("app_project_upload_done", String(u.actor_id), APP_UPLOAD_DONES_PER_HOUR, HOUR);
  if (slot === null) return tooMany("app_project_upload_done", String(u.actor_id), HOUR);
  try {
    const row = await completeLibraryUpload(u, uploadId, readAnalysis(b));
    const track = await trackView(u.id, Number(row.id));
    // Deleted in a race after the check above: the library saved it in no project all the same.
    const inProject = started !== null && (await q.get("SELECT 1 FROM library_tracks WHERE id = ? AND user_id = ? AND folder_id IS NOT NULL", row.id, u.id));
    return json(started !== null && !inProject ? { track, projectGone: true } : { track });
  } catch (e) {
    if (e instanceof UploadHeld) return json({ track: null, status: "scanning", message: e.reason === "budget" || e.reason === "budget_all" ? HELD_BUDGET : HELD }, 202);
    // A refusal (file didn't arrive, expired or being saved, not audio, flagged) hands the slot back.
    if (e instanceof IntakeError && e.status < 500) await handBack(slot);
    if (e instanceof IntakeError) return fail(e.status === 410 ? GONE : e.message, e.status);
    console.error("[v1:project-upload:complete]", e);
    return fail("The file arrived but couldn't be saved, so nothing was added. Upload it again.", 500);
  }
}

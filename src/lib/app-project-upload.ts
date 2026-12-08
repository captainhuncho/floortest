import "server-only";
import { appUserAgreed } from "./app-auth";
import { appTrackId } from "./app-track-id";
import { fail, unauthorized } from "./api-v1";
import { getFolder } from "./library";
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
 * The signed-in owner working their own desk, or an answer to send. Fails closed: anything that isn't the owner on
 * their own desk (a member mapped onto a team desk, should the app ever do that) is refused.
 */
export async function uploadOwner(req: Request): Promise<User | Response> {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!ownsDesk(u)) return fail("Only the account owner can add music here.", 403);
  return u;
}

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

/** A title as plain text: control characters and path separators (/ \\) removed, then trimmed to 200. Never part of a key. */
export const cleanTitle = (raw: string) => raw.replace(/[\u0000-\u001f\u007f/\\]/g, "").trim().slice(0, 200);

/** The title: the one sent, or the file name without its extension, cleaned either way. */
export const titleFor = (sent: unknown, fileName: string) =>
  cleanTitle(typeof sent === "string" && sent.trim() ? sent : fileName.replace(/\.(wav|mp3)$/i, ""));

/** The project an upload of this desk was started for: undefined when there's no such upload for this desk. */
export async function uploadProject(deskId: number, uploadId: string): Promise<number | null | undefined> {
  const row = await q.get<{ meta: string }>("SELECT meta FROM uploads WHERE id = ? AND receiver_id = ?", uploadId, deskId);
  if (!row) return undefined;
  const meta = JSON.parse(row.meta) as { folderId?: number | null };
  return meta.folderId == null ? null : Number(meta.folderId);
}

/** The track the app gets back: named columns only. */
export async function trackView(deskId: number, id: number) {
  const t = await q.get<{ id: number; title: string; duration: number | null }>("SELECT id, title, duration FROM library_tracks WHERE id = ? AND user_id = ?", id, deskId);
  return t ? { id: Number(t.id), title: t.title, durationSec: t.duration == null ? null : Math.round(Number(t.duration)), status: "ready" as const } : null;
}

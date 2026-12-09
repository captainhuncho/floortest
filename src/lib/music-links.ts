import "server-only";
import crypto from "node:crypto";
import { asPerson, now, q, type User } from "./db";
import { env } from "./env";
import { withoutHeld } from "./file-digests";
import { servableArt } from "./app-projects";
import { IMAGE_TYPES } from "./images";
import { APP_URL } from "./mail";
import { allow } from "./ratelimit";
import { storage } from "./storage";
import { switchOn } from "./switches";
import { hashToken } from "./token-hash";

/**
 * Listen links from Projects (board #398): the account holder sends one track, project or project folder to anyone.
 * The link covers the tracks it had when it was made, minus any since deleted, moved out or held back, so it only
 * shrinks. Recipients see only the fields the page shows. Owner-only: teammates and staff can't make or manage them.
 */
const DAY = 86_400_000;
export const LINK_DAYS = [1, 7, 14, 30] as const;
export const DEFAULT_LINK_DAYS = 14;
export const EXTEND_DAYS = [7, 14, 30] as const;
export const MAX_LINK_DAYS = 30;
export const LIVE_LINK_CAP = 20;
export const FROM_MAX = 60;
export const MESSAGE_MAX = 280;
export const DAILY_PLAYS = 500;
/** How long play records (with a keyed hash of the address) are kept (owner, 7 Dec). */
export const PLAY_LOG_DAYS = 3;
/** How long a link's own row is kept after it expired or was cancelled (owner, 7 Dec). */
export const LINK_KEEP_DAYS = 90;
export const CREATE_BODY_MAX = 4 * 1024;
const OPEN_BODY_MAX = 1024;

export const LIMITS = {
  createHour: [10, 3_600_000],
  createDay: [50, DAY],
  change: [30, 3_600_000],
  read: [60, 60_000],
  failed: [20, 60_000],
  issue: [30, 60_000],
  media: [300, 60_000],
  downloadIp: [20, 3_600_000],
  downloadLink: [200, DAY],
  audioIp: [600, 3_600_000],
  audioLinkFirst: [1_000, DAY],
  postIp: [120, 60_000],
  // Heard reports per address: one per play id anyway, so this only stops a flood of made-up ones.
  heard: [60, 60_000],
} as const;
/** Longest track, artist or project name shown to a recipient. */
const NAME_MAX = 200;

export type LinkKind = "track" | "project" | "folder";
type LinkRow = {
  id: number;
  id_hash: string;
  user_id: number;
  kind: LinkKind;
  item_id: number;
  from_name: string;
  message: string;
  allow_download: boolean;
  expires_at: number;
  revoked_at: number | null;
  plays_day: number | null;
  plays_today: number;
  suspended: boolean;
};
type LiveTrack = { id: number; n: number; title: string; artist: string; duration: number | null; file_key: string; mime: string };

export class LinkError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Trimmed plain text with control characters and direction overrides removed, so a name can't pretend to be another. */
export function plainText(v: unknown, max: number) {
  if (typeof v !== "string") return "";
  const s = v.replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF؜‎‏‪-‮⁦-⁩]/g, "").trim();
  return [...s].slice(0, max).join("").trim();
}

/** The account holder working their own desk; anyone else (a teammate, staff viewing it) gets null. */
export const linkOwner = (u: User | null | undefined) => (u && u.actor_id === u.id ? u : null);

const linkStatus = (r: { expires_at: number; revoked_at: number | null }, t = now()) =>
  r.revoked_at ? "cancelled" : r.expires_at <= t ? "expired" : r.expires_at - t < 2 * DAY ? "expiring" : "active";

// ---------- owner side ----------

async function itemTracks(desk: number, kind: LinkKind, itemId: number) {
  const cols = "t.id, t.file_key";
  if (kind === "track") return q.all<{ id: number; file_key: string }>(`SELECT ${cols} FROM library_tracks t WHERE t.id = ? AND t.user_id = ?`, itemId, desk);
  if (kind === "project") {
    if (!(await q.get("SELECT 1 FROM library_folders WHERE id = ? AND user_id = ?", itemId, desk))) return null;
    return q.all<{ id: number; file_key: string }>(`SELECT ${cols} FROM library_tracks t WHERE t.folder_id = ? AND t.user_id = ? ORDER BY t.created_at, t.id`, itemId, desk);
  }
  if (!(await q.get("SELECT 1 FROM desk_folders WHERE id = ? AND user_id = ? AND kind = 'project'", itemId, desk))) return null;
  return q.all<{ id: number; file_key: string }>(
    `SELECT ${cols} FROM library_tracks t JOIN library_folders f ON f.id = t.folder_id AND f.user_id = t.user_id
     WHERE f.desk_folder_id = ? AND t.user_id = ? ORDER BY f.created_at, f.id, t.created_at, t.id`,
    itemId,
    desk,
  );
}

const isKind = (v: unknown): v is LinkKind => v === "track" || v === "project" || v === "folder";
const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 2 ** 31 - 1;

/** Makes a link. Returns the address once: only its hash is kept, so it can't be shown again. */
export async function createLink(owner: User, b: Record<string, unknown>) {
  if (!isKind(b.kind) || !isId(b.itemId)) throw new LinkError("Choose a track, project or folder to send.", 400);
  const days = b.days === undefined ? DEFAULT_LINK_DAYS : b.days;
  if (!LINK_DAYS.includes(days as never)) throw new LinkError("Choose how long the link works.", 400);
  if (b.allowDownload !== undefined && typeof b.allowDownload !== "boolean") throw new LinkError("Choose whether they can download.", 400);
  const fromName = plainText(b.fromName, FROM_MAX);
  const message = plainText(b.message, MESSAGE_MAX);
  if (!(await allow("music_link_create_h", String(owner.id), ...LIMITS.createHour)) || !(await allow("music_link_create_d", String(owner.id), ...LIMITS.createDay)))
    throw new LinkError("Too many links made. Try again later.", 429);
  const found = await asPerson(owner.id, () => itemTracks(owner.id, b.kind as LinkKind, b.itemId as number));
  if (found === null || (b.kind === "track" && !found.length)) throw new LinkError("That isn't there any more.", 404);
  // The file hold is read as the system (it isn't a per-person table), outside the owner's rules.
  const tracks = await withoutHeld(found, (r) => r.file_key);
  if (!tracks.length) throw new LinkError("Add a track first.", 400);
  // One holder's new links are made one at a time (a lock on that holder), so two at once can't both pass the cap.
  return asPerson(owner.id, () => q.tx(async (db) => {
    await db.get("SELECT pg_advisory_xact_lock(hashtext(?))", `music_links:${owner.id}`);
    const t = now();
    const live = await db.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM music_links WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?", owner.id, t);
    if ((live?.n ?? 0) >= LIVE_LINK_CAP) throw new LinkError("You've reached the limit of live links. Cancel one you don't need, then try again.", 409);
    const secret = crypto.randomBytes(24).toString("base64url");
    const expiresAt = t + (days as number) * DAY;
    const row = await db.get<{ id: number }>(
      "INSERT INTO music_links (id_hash, kind, item_id, from_name, message, allow_download, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id",
      hashToken(secret), b.kind, b.itemId, fromName, message, b.allowDownload === true, t, expiresAt,
    );
    const id = Number(row!.id);
    for (const [i, tr] of tracks.entries()) await db.run("INSERT INTO music_link_tracks (link_id, track_id, position) VALUES (?,?,?)", id, tr.id, i + 1);
    await db.run("INSERT INTO music_link_events (link_id, kind, at) VALUES (?, 'created', ?)", id, t);
    return { id, url: `${APP_URL}/listen#${secret}`, expiresAt, tracks: tracks.length };
  }));
}

/** The owner's links, newest first: never the address or its hash. */
export async function listLinks(owner: User) {
  const t = now();
  const rows = await asPerson(owner.id, () =>
    q.all<{ id: number; kind: LinkKind; item_id: number; from_name: string; message: string; allow_download: boolean; created_at: number; expires_at: number; revoked_at: number | null; opens: number; plays: number; downloads: number; plays_day: number | null; plays_today: number; tracks: number }>(
      `SELECT l.id, l.kind, l.item_id, l.from_name, l.message, l.allow_download, l.created_at, l.expires_at, l.revoked_at, l.opens, l.plays, l.downloads, l.plays_day, l.plays_today,
         (SELECT COUNT(*) FROM music_link_tracks m WHERE m.link_id = l.id) AS tracks
       FROM music_links l WHERE l.user_id = ? ORDER BY l.created_at DESC, l.id DESC LIMIT 200`,
      owner.id,
    ),
  );
  const names = await itemNames(owner.id, rows);
  return rows.map((r) => ({
    id: Number(r.id),
    kind: r.kind,
    itemId: Number(r.item_id),
    itemName: names.get(`${r.kind}:${r.item_id}`) ?? null,
    tracks: Number(r.tracks),
    fromName: r.from_name,
    message: r.message,
    allowDownload: !!r.allow_download,
    createdAt: Number(r.created_at),
    expiresAt: Number(r.expires_at),
    revokedAt: r.revoked_at === null ? null : Number(r.revoked_at),
    status: linkStatus({ expires_at: Number(r.expires_at), revoked_at: r.revoked_at }, t),
    opens: Number(r.opens),
    plays: Number(r.plays),
    downloads: Number(r.downloads),
    pausedToday: r.plays_day === utcDay(t) && Number(r.plays_today) >= DAILY_PLAYS,
  }));
}

async function itemNames(desk: number, rows: { kind: LinkKind; item_id: number }[]) {
  const names = new Map<string, string>();
  const ids = (k: LinkKind) => [...new Set(rows.filter((r) => r.kind === k).map((r) => Number(r.item_id)))];
  const read = async (k: LinkKind, sql: string) => {
    const list = ids(k);
    if (!list.length) return;
    for (const r of await q.all<{ id: number; name: string }>(`${sql} AND id IN (${list.map(() => "?").join(",")})`, desk, ...list)) names.set(`${k}:${r.id}`, r.name);
  };
  await read("track", "SELECT id, title AS name FROM library_tracks WHERE user_id = ?");
  await read("project", "SELECT id, name FROM library_folders WHERE user_id = ?");
  await read("folder", "SELECT id, name FROM desk_folders WHERE user_id = ?");
  return names;
}

/**
 * Changes a live or expired link: `days` sets it to work that long from now (never past MAX_LINK_DAYS); `fromName` sets
 * or clears the name the recipient sees (empty or null clears it). A cancelled link stays as it is.
 */
export async function updateLink(owner: User, id: number, b: Record<string, unknown> | null) {
  if (!isId(id)) throw new LinkError("That link isn't there.", 404);
  if (!b || Object.keys(b).some((k) => k !== "days" && k !== "fromName") || (b.days === undefined && b.fromName === undefined))
    throw new LinkError("Choose how long the link works, or the name it shows.", 400);
  if (b.days !== undefined && !EXTEND_DAYS.includes(b.days as never)) throw new LinkError("Choose how long the link works.", 400);
  let fromName: string | undefined;
  if (b.fromName !== undefined) {
    if (b.fromName !== null && typeof b.fromName !== "string") throw new LinkError("The name must be text.", 400);
    fromName = plainText(b.fromName ?? "", FROM_MAX + 1);
    if ([...fromName].length > FROM_MAX) throw new LinkError(`Keep the name to ${FROM_MAX} characters.`, 400);
  }
  if (!(await allow("music_link_change", String(owner.id), ...LIMITS.change))) throw new LinkError("Too many changes. Try again later.", 429);
  return asPerson(owner.id, async () => {
    const t = now();
    const expiresAt = b.days === undefined ? null : t + Math.min(b.days as number, MAX_LINK_DAYS) * DAY;
    const r = await q.get<{ id: number; expires_at: number; from_name: string }>(
      `UPDATE music_links SET expires_at = COALESCE(?, expires_at), from_name = COALESCE(?, from_name)
       WHERE id = ? AND user_id = ? AND revoked_at IS NULL RETURNING id, expires_at, from_name`,
      expiresAt, fromName ?? null, id, owner.id,
    );
    if (!r) {
      const there = await q.get("SELECT 1 FROM music_links WHERE id = ? AND user_id = ?", id, owner.id);
      throw there ? new LinkError("A cancelled link can't be changed. Make a new link instead.", 409) : new LinkError("That link isn't there.", 404);
    }
    if (expiresAt !== null) await q.run("INSERT INTO music_link_events (link_id, kind, at) VALUES (?, 'extended', ?)", id, t);
    if (fromName !== undefined) await q.run("INSERT INTO music_link_events (link_id, kind, at) VALUES (?, 'edited', ?)", id, t);
    return { id, expiresAt: Number(r.expires_at), fromName: r.from_name };
  });
}

/** Cancels a link at once, for good. */
export async function cancelLink(owner: User, id: number) {
  if (!isId(id)) throw new LinkError("That link isn't there.", 404);
  if (!(await allow("music_link_change", String(owner.id), ...LIMITS.change))) throw new LinkError("Too many changes. Try again later.", 429);
  return asPerson(owner.id, async () => {
    const t = now();
    const r = await q.get<{ id: number }>("UPDATE music_links SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL RETURNING id", t, id, owner.id);
    if (r) await q.run("INSERT INTO music_link_events (link_id, kind, at) VALUES (?, 'cancelled', ?)", id, t);
    else if (!(await q.get("SELECT 1 FROM music_links WHERE id = ? AND user_id = ?", id, owner.id))) throw new LinkError("That link isn't there.", 404);
    return { id, cancelled: true };
  });
}

// ---------- recipient side ----------

const RECIPIENT_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; sandbox",
};
const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: RECIPIENT_HEADERS });
/** One answer for unknown, cancelled, paused and switched-off links. */
export const notAvailable = () => answer({ error: "This link isn't available." }, 404);
const expiredAnswer = () => answer({ expired: true }, 410);
const pausedAnswer = () => answer({ paused: true }, 410);
const tooMany = () => answer({ error: "Too many requests. Try again shortly." }, 429);

const utcDay = (t: number) => Math.floor(t / DAY);
const key = (label: string) => Buffer.from(crypto.hkdfSync("sha256", env.secret, "", label, 32));
let streamKey: Buffer | undefined;
let ipKey: Buffer | undefined;
const ipTag = (ip: string) => crypto.createHmac("sha256", (ipKey ??= key("music-link-ip-v1"))).update(ip).digest("base64url");
const secretOk = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{32}$/.test(v);

let failedLookups = 0;
function noteFailedLookup() {
  failedLookups++;
  console.info(`[listen] failed lookups since start: ${failedLookups}`);
}

/** The pause-all switch first, then the feature switch. */
async function closed() {
  return (await switchOn("music_links_paused")) || !(await switchOn("music_links"));
}

/** The JSON body, read only up to `max` bytes: a larger stated or actual size is refused without reading the rest. */
async function readBody(req: Request, max: number): Promise<Record<string, unknown> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null;
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    const text = Buffer.concat(chunks).toString("utf8");
    if (!text) return null;
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

const LINK_COLS = `l.id, l.id_hash, l.user_id, l.kind, l.item_id, l.from_name, l.message, l.allow_download, l.expires_at, l.revoked_at, l.plays_day, l.plays_today,
  (u.suspended_at IS NOT NULL) AS suspended`;
const byHash = (hash: string) => q.get<LinkRow>(`SELECT ${LINK_COLS} FROM music_links l JOIN users u ON u.id = l.user_id WHERE l.id_hash = ?`, hash);
const byId = (id: number) => q.get<LinkRow>(`SELECT ${LINK_COLS} FROM music_links l JOIN users u ON u.id = l.user_id WHERE l.id = ?`, id);

/** Cancelled or owner suspended: gone (the same answer as unknown), whether or not it has also expired. */
const linkState = (l: LinkRow | undefined, t = now()) => (!l || l.revoked_at !== null || l.suspended ? "gone" : Number(l.expires_at) <= t ? "expired" : "live");

async function liveTracks(l: LinkRow): Promise<LiveTrack[]> {
  const where =
    l.kind === "track"
      ? "t.id = l.item_id"
      : l.kind === "project"
        ? "t.folder_id = l.item_id"
        : "EXISTS (SELECT 1 FROM library_folders f WHERE f.id = t.folder_id AND f.user_id = t.user_id AND f.desk_folder_id = l.item_id)";
  const rows = await q.all<LiveTrack>(
    `SELECT t.id, m.position AS n, t.title, t.artist, t.duration, t.file_key, t.mime
     FROM music_link_tracks m JOIN music_links l ON l.id = m.link_id JOIN library_tracks t ON t.id = m.track_id AND t.user_id = l.user_id
     WHERE m.link_id = ? AND ${where} ORDER BY m.position`,
    l.id,
  );
  return withoutHeld(rows, (r) => r.file_key);
}

async function linkTitle(l: LinkRow) {
  const sql = { track: "SELECT title AS name FROM library_tracks", project: "SELECT name FROM library_folders", folder: "SELECT name FROM desk_folders" }[l.kind];
  return plainText((await q.get<{ name: string }>(`${sql} WHERE id = ? AND user_id = ?`, l.item_id, l.user_id))?.name, NAME_MAX);
}

async function coverKey(l: LinkRow) {
  if (l.kind === "folder") return null;
  const row =
    l.kind === "project"
      ? await q.get<{ art_key: string | null }>("SELECT art_key FROM library_folders WHERE id = ? AND user_id = ?", l.item_id, l.user_id)
      : await q.get<{ art_key: string | null }>(
          "SELECT f.art_key FROM library_tracks t JOIN library_folders f ON f.id = t.folder_id AND f.user_id = t.user_id WHERE t.id = ? AND t.user_id = ?",
          l.item_id,
          l.user_id,
        );
  return row?.art_key && servableArt(row.art_key) ? row.art_key : null;
}

// Opaque media addresses: encrypted and authenticated, holding no link secret, no storage key and no readable id.
type Purpose = "a" | "d" | "i" | "p";
export function mediaAddress(purpose: Purpose, linkId: number, trackId: number, exp: number) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", (streamKey ??= key("music-link-stream-v1")), iv);
  const body = Buffer.concat([c.update(`${purpose}.${linkId}.${trackId}.${exp}`, "utf8"), c.final()]);
  return Buffer.concat([iv, body, c.getAuthTag()]).toString("base64url");
}
export function readAddress(purpose: Purpose, token: string, t = now()) {
  if (!/^[A-Za-z0-9_-]{40,120}$/.test(token)) return null;
  const raw = Buffer.from(token, "base64url");
  if (raw.length < 29) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", (streamKey ??= key("music-link-stream-v1")), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(raw.length - 16));
    const [p, linkId, trackId, exp] = Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString("utf8").split(".");
    if (p !== purpose || !(Number(exp) > t)) return null;
    return { linkId: Number(linkId), trackId: Number(trackId), exp: Number(exp) };
  } catch {
    return null;
  }
}
const mediaExp = (duration: number | null, t = now()) => t + Math.max(10 * 60_000, ((duration ?? 0) + 5 * 60) * 1000);
/** How long a play id lasts: a start paused and resumed later the same day keeps it, so it still counts once. */
export const PLAY_ID_MS = 6 * 3_600_000;

/** POST {secret}: what the recipient page shows, and nothing else. */
export async function openLink(req: Request, ip: string) {
  if (await closed()) return notAvailable();
  const ipk = ipTag(ip);
  if (!(await allow("listen_post_ip", ipk, ...LIMITS.postIp))) return tooMany();
  const b = await readBody(req, OPEN_BODY_MAX);
  const secret = b?.secret;
  if (!secretOk(secret)) {
    if (!(await allow("listen_failed", ipk, ...LIMITS.failed))) return tooMany();
    noteFailedLookup();
    return notAvailable();
  }
  const hash = hashToken(secret);
  if (!(await allow("listen_read", `${ipk}.${hash}`, ...LIMITS.read))) return tooMany();
  const l = await byHash(hash);
  const state = linkState(l);
  // Unknown and cancelled take the same path: one more limited, counted lookup, then the same answer.
  if (state === "gone") {
    if (!(await allow("listen_failed", ipk, ...LIMITS.failed))) return tooMany();
    noteFailedLookup();
    return notAvailable();
  }
  if (state === "expired") return expiredAnswer();
  const link = l!;
  await q.run("UPDATE music_links SET opens = opens + 1 WHERE id = ?", link.id);
  const t = now();
  const tracks = await liveTracks(link);
  const cover = await coverKey(link);
  return answer({
    // What was sent: one track, a project or a folder, so the page can name it. Nothing else about the link.
    kind: link.kind,
    title: await linkTitle(link),
    cover: cover ? `/api/listen/i/${mediaAddress("i", link.id, 0, mediaExp(null, t))}` : null,
    from: link.from_name,
    message: link.message,
    tracks: tracks.map((tr) => ({ n: Number(tr.n), title: plainText(tr.title, NAME_MAX), artist: plainText(tr.artist, NAME_MAX), duration: tr.duration === null ? null : Number(tr.duration) })),
    allowDownload: !!link.allow_download,
    expiresAt: Number(link.expires_at),
    pausedToday: link.plays_day === utcDay(t) && Number(link.plays_today) >= DAILY_PLAYS,
  });
}

/** The link and track a recipient's POST {secret, n} names, after the same checks for every listen step; else the answer. */
async function listenTarget(req: Request, ip: string): Promise<{ link: LinkRow; track: LiveTrack; ipk: string; play: unknown } | Response> {
  if (await closed()) return notAvailable();
  const ipk = ipTag(ip);
  if (!(await allow("listen_post_ip", ipk, ...LIMITS.postIp)) || !(await allow("listen_issue", ipk, ...LIMITS.issue))) return tooMany();
  const b = await readBody(req, OPEN_BODY_MAX);
  if (!secretOk(b?.secret)) {
    noteFailedLookup();
    return notAvailable();
  }
  const l = await byHash(hashToken(b.secret as string));
  const state = linkState(l);
  if (state === "gone") {
    noteFailedLookup();
    return notAvailable();
  }
  if (state === "expired") return expiredAnswer();
  const track = (await liveTracks(l!)).find((tr) => Number(tr.n) === b?.n);
  if (!track) return notAvailable();
  return { link: l!, track, ipk, play: b?.play };
}

/** Seconds of a start a recipient must hear before it counts as a play (owner, 8 Dec: "projects after 10 seconds"). */
export const HEARD_SECONDS = 10;

/** The play id, if it was issued for this link and track and hasn't run out; else null. */
function playFor(link: LinkRow, track: LiveTrack, play: unknown, t = now()) {
  if (typeof play !== "string") return null;
  const p = readAddress("p", play, t);
  return p && p.linkId === link.id && p.trackId === track.id ? play : null;
}

/**
 * POST {secret, n, play?}: the track's audio (and download) address, and a play id for this start. Starting a track
 * doesn't count: the page reports a play with that id once HEARD_SECONDS of the start have been heard (heardLink).
 * A resume after the address ran out sends the id it holds and gets the same one back, so the start still counts once.
 * A link paused for the day plays nothing.
 */
export async function playLink(req: Request, ip: string) {
  const target = await listenTarget(req, ip);
  if (target instanceof Response) return target;
  const { link, track } = target;
  const t = now();
  if (link.plays_day === utcDay(t) && Number(link.plays_today) >= DAILY_PLAYS) return pausedAnswer();
  const exp = mediaExp(track.duration, t);
  return answer({
    audio: `/api/listen/a/${mediaAddress("a", link.id, track.id, exp)}`,
    download: link.allow_download ? `/api/listen/d/${mediaAddress("d", link.id, track.id, exp)}` : null,
    play: playFor(link, track, target.play, t) ?? mediaAddress("p", link.id, track.id, t + PLAY_ID_MS),
  });
}

/**
 * POST {secret, n, play}: the recipient has heard HEARD_SECONDS of the start /play gave that id, so it's one play (owner, 8 Dec:
 * every start that reaches it is its own play). Counted on the link, within its daily cap, and logged for the owner's
 * bell with only a keyed hash of the address, kept PLAY_LOG_DAYS.
 */
export async function heardLink(req: Request, ip: string, viewer: number[] = []) {
  const target = await listenTarget(req, ip);
  if (target instanceof Response) return target;
  const { link, track, ipk } = target;
  if (!(await allow("listen_heard", ipk, ...LIMITS.heard))) return tooMany();
  // Bound to the start /play just issued: a missing, forged, run-out or other track's id counts nothing, nor one sent
  // sooner than HEARD_SECONDS after /play issued it (two quick calls can't make a play), and each id counts once (its
  // one slot lasts as long as the id). Same answer every time.
  const play = playFor(link, track, target.play);
  const issued = play ? readAddress("p", play)!.exp - PLAY_ID_MS : 0;
  if (play && now() < issued + HEARD_SECONDS * 1000) return answer({ ok: true });
  if (!play || !(await allow("listen_heard_play", hashToken(play), 1, PLAY_ID_MS))) return answer({ ok: true });
  // The maker's own listening never counts (owner, 8 Dec): no play, no log row, no bell. Same answer, nothing stored.
  if (viewer.includes(Number(link.user_id))) return answer({ ok: true });
  const t = now();
  const day = utcDay(t);
  // The count and its log row in one transaction: never a count without its bell row, or the other way round.
  const counted = await q.tx(async (db) => {
    const row = await db.get(
      `UPDATE music_links SET plays = plays + 1,
         plays_today = CASE WHEN plays_day = ? THEN plays_today + 1 ELSE 1 END, plays_day = ?
       WHERE id = ? AND (plays_day IS DISTINCT FROM ? OR plays_today < ?) RETURNING id`,
      day, day, link.id, day, DAILY_PLAYS,
    );
    if (row) await db.run("INSERT INTO music_link_plays (link_id, track_id, ip_hash, at) VALUES (?,?,?,?)", link.id, track.id, ipk, t);
    return !!row;
  });
  if (!counted) return pausedAnswer();
  return answer({ ok: true });
}

/**
 * The owner's bell: plays on their own listen links, newest first after the bell's cursor (`older`: SQL from
 * bell-cursor.ts with fixed column names and bound values). Listeners are anonymous, so each row is "Someone".
 * Rows last as long as the play log (PLAY_LOG_DAYS); nothing shows while the feature is off.
 */
export async function musicLinkPlaysFor(ownerId: number, [older, olderArgs]: [string, number[]], limit: number) {
  if (await closed()) return [];
  return q.all<{ id: number; at: number; title: string | null; kind: LinkKind; item_id: number }>(
    `SELECT p.id, p.at, t.title, l.kind, l.item_id
     FROM music_link_plays p JOIN music_links l ON l.id = p.link_id LEFT JOIN library_tracks t ON t.id = p.track_id AND t.user_id = l.user_id
     WHERE l.user_id = ? AND ${older} ORDER BY p.at DESC, p.id DESC LIMIT ?`,
    ownerId,
    ...olderArgs,
    limit,
  );
}

/** A download name with nothing that could break the header: letters kept, separators and quotes dropped. */
export function downloadName(title: string, mime: string) {
  const base = plainText(title, NAME_MAX).replace(/["\\/]/g, "").trim().slice(0, 120) || "track";
  const name = `${base}.${mime === "audio/mpeg" ? "mp3" : "wav"}`;
  return `attachment; filename="${name.replace(/[^\x20-\x7E]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** GET audio (a), download (d) or cover (i): the address, then the link and track checked again on every request. */
export async function serveMedia(req: Request, ip: string, purpose: Purpose, token: string) {
  if (await closed()) return notAvailable();
  const ipk = ipTag(ip);
  if (!(await allow("listen_media", ipk, ...LIMITS.media))) return tooMany();
  const addr = readAddress(purpose, token);
  if (!addr) return notAvailable();
  const l = await byId(addr.linkId);
  const state = linkState(l);
  if (state === "gone") return notAvailable();
  if (state === "expired") return expiredAnswer();
  const link = l!;
  let fileKey: string;
  let mime: string;
  let title = "";
  if (purpose === "i") {
    const k = await coverKey(link);
    if (!k) return notAvailable();
    fileKey = k;
    mime = IMAGE_TYPES[k.split(".").pop() as keyof typeof IMAGE_TYPES];
  } else {
    if (purpose === "d" && !link.allow_download) return notAvailable();
    const track = (await liveTracks(link)).find((tr) => Number(tr.id) === addr.trackId);
    if (!track) return notAvailable();
    fileKey = track.file_key;
    mime = track.mime;
    title = track.title;
  }
  // A download always sends the whole file and always counts, so a partial or suffix range can't slip past the caps.
  const range = purpose === "d" ? null : req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (purpose === "a") {
    // Audio is metered too: every request per listener per link each hour, and whole-file starts per link each day.
    // A suffix range (bytes=-N) can fetch the whole file, so it counts as a start. Accepted: bytes=1- (nearly the
    // whole file) counts as a seek; the per-listener hourly cap bounds it.
    const fromStart = !range || range[1] === "0" || range[1] === "";
    if (!(await allow("listen_audio_ip", `${ipk}.${link.id_hash}`, ...LIMITS.audioIp))) return tooMany();
    if (fromStart && !(await allow("listen_audio_link", link.id_hash, ...LIMITS.audioLinkFirst))) return tooMany();
  }
  if (purpose === "d") {
    if (!(await allow("listen_dl_ip", `${ipk}.${link.id_hash}`, ...LIMITS.downloadIp)) || !(await allow("listen_dl_link", link.id_hash, ...LIMITS.downloadLink))) return tooMany();
    await q.run("UPDATE music_links SET downloads = downloads + 1 WHERE id = ?", link.id);
  }
  const store = await storage();
  const head = await store.head(fileKey);
  if (!head) return notAvailable();
  const size = head.size;
  const base: Record<string, string> = {
    ...RECIPIENT_HEADERS,
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Content-Disposition": purpose === "d" ? downloadName(title, mime) : "inline",
  };
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) return new Response(null, { status: 416, headers: { ...RECIPIENT_HEADERS, "Content-Range": `bytes */${size}` } });
    const { body } = await store.stream(fileKey, { start, end });
    return new Response(body, { status: 206, headers: { ...base, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) } });
  }
  const { body } = await store.stream(fileKey);
  return new Response(body, { headers: { ...base, "Content-Length": String(size) } });
}

/** Retention: play records after PLAY_LOG_DAYS; links (with their lists and events) LINK_KEEP_DAYS after they ended. */
export async function purgeMusicLinks(t = now()) {
  const plays = await q.run("DELETE FROM music_link_plays WHERE at < ?", t - PLAY_LOG_DAYS * DAY);
  const links = await q.run("DELETE FROM music_links WHERE (revoked_at IS NOT NULL AND revoked_at < ?) OR expires_at < ?", t - LINK_KEEP_DAYS * DAY, t - LINK_KEEP_DAYS * DAY);
  return { plays: plays.changes, links: links.changes };
}

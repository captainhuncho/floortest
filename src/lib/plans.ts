import { cleanText } from "./clean-text";

/* Plans (names, prices, limits, features) live in the database: see plan-store.ts and Admin → Plans. */

export const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
export const ACCEPTED_EXT = [".wav", ".mp3"];

export const RESERVED_HANDLES = new Set([
  "api", "dashboard", "sent", "waitlist", "login", "signup", "logout", "t", "s", "settings", "pricing", "about", "admin", "floortest", "v", "trust", "licenses", "contact", "terms", "accept-terms", "privacy", "forgot", "reset", "verify-email", "confirm-email", "unsubscribe", "robots.txt", "sitemap.xml", "icon.svg", "_next", "static", "favicon.ico",
  // Every other top-level page in src/app, so no one can hold a handle a page shadows, and a visit to it is never counted
  // as someone's receiving link (Safety review of #435, 5 Nov).
  "c", "receipt", "join", "invite", "cookies", "security", "takedown", "coming-soon", "content-rules", "privacy-choices", "law-enforcement",
  "subprocessors", "newsletter", "signed-out", "ops-login", "restore", "receive-new-music", "after-you-send-a-track",
  // Pages the native app opens in a sheet (board #65).
  "app",
  // The visit counter's name for pages we don't serve, never a receiver's link.
  "other",
  // The static folders the proxy skips (src/proxy.ts matcher): a link name there would get no proxy at all (Safety
  // review of #476).
  "auth", "brand", "icons", "motion", "tour", "fonts", "images",
  // Names Next.js itself answers to: on Vercel /index serves the home page, and /404 and /500 its error pages. Receiving
  // links are open while the site is gated, so these must never count as one (Safety review of #503, 10 Nov).
  "index", "404", "500",
  // Old addresses next.config.ts redirects elsewhere: a link name here would never load, because the redirect answers
  // first (Safety follow-up to #503). tests/visit-counter.test.ts checks every one-part redirect source is listed.
  "dj", "sender", "mobile", "activity", "collections", "operations", "share", "confirm-sender",
]);

/** Signal definitions. These are shown to receivers and senders, so they must stay strict. */
export const SIGNALS = {
  listened: "Played for at least 30 seconds, or a quarter of the track if it's shorter",
  downloaded: "The original file finished downloading",
  kept: "The receiver explicitly kept it. Private to the receiver",
  replied: "The receiver sent you a message",
  playedOut: "The receiver played it out in a set",
} as const;
export const LISTEN_MIN_SECONDS = 30;
export const LISTEN_MIN_FRACTION = 0.25;
export const listenThreshold = (duration: number | null | undefined) =>
  duration && duration > 0 ? Math.min(LISTEN_MIN_SECONDS, duration * LISTEN_MIN_FRACTION) : LISTEN_MIN_SECONDS;
/** The player checks in about this often while a track plays; the server counts the time (src/lib/review.ts). */
export const LISTEN_BEAT_MS = 10_000;
/** The most one check-in can add, however long since the last: a paused or backgrounded tab earns nothing extra. */
export const LISTEN_BEAT_CAP_MS = 15_000;

/** Retention: kept tracks stay until the receiver deletes them. */
export const RETAIN_UNREVIEWED_DAYS = 90;
export const RETAIN_PASSED_DAYS = 30;
const DAY = 86_400_000;
/**
 * What a sender's receipt says when nothing was heard. Driven by time since delivery, never by the file's deletion:
 * "Not for me" files leave sooner than undecided ones, so showing when a file left would tell the sender the decision.
 */
export function unheardAfterWindow(t: { played_at: number | null; created_at: number }, now = Date.now()) {
  return !t.played_at && now >= t.created_at + RETAIN_UNREVIEWED_DAYS * DAY;
}
export function deletesAt(t: { decision: string | null; decided_at: number | null; created_at: number }) {
  if (t.decision === "kept") return null;
  if (t.decision === "passed") return (t.decided_at ?? t.created_at) + RETAIN_PASSED_DAYS * DAY;
  return t.created_at + RETAIN_UNREVIEWED_DAYS * DAY;
}

/** Intake limits per receiving link. */
export const RATE_PER_IP_PER_HOUR = 10;
export const RATE_PER_EMAIL_PER_DAY = 5;
/** Most tracks in one EP or album (Send folders). A release counts as one send against the daily limit. */
export const MAX_RELEASE_TRACKS = 12;

/** Sender-declared context. Labels are shared by both public page styles and the review panel. */
/** What the sender declared about AI when sending. */
export const AI_USE = { none: "No AI used", partial: "Made with some AI", full: "Fully AI-generated" } as const;
export const RELEASE_STATUS = { unsigned: "Unreleased", signed: "Signed, forthcoming", released: "Already released" } as const;
export const MIX_STATUS = { raw: "Raw / work in progress", mixed: "Mixed, not mastered", mastered: "Fully mixed & mastered" } as const;

/** Offered to senders when a collection hasn't set its own genre list. */
export const DEFAULT_GENRES = [
  "Afro House",
  "Amapiano",
  "Gqom",
  "Afrobeats",
  "House",
  "Deep House",
  "Tech House",
  "Techno",
  "Melodic Techno",
  "Minimal / Deep Tech",
  "Progressive House",
  "Disco / Nu-Disco",
  "UK Garage",
  "Drum & Bass",
  "Dubstep / Bass",
  "Dancehall",
  "Hip-Hop / R&B",
  "Downtempo / Electronica",
];
export const MAX_GENRE_LENGTH = 40;
/** Separate tracks in one send (not a folder); they share MAX_UPLOAD_BYTES. */
export const MAX_BATCH_TRACKS = 3;
/** A collection names up to this many genres for senders to pick from. */
export const MAX_COLLECTION_GENRES = 6;

/** A collection's own genre list, or the defaults. */
export function genresFor(c: { genres: string } | undefined | null): { list: string[]; custom: boolean } {
  try {
    const parsed = c?.genres ? JSON.parse(c.genres) : null;
    if (Array.isArray(parsed) && parsed.length) return { list: parsed.filter((g) => typeof g === "string").slice(0, MAX_COLLECTION_GENRES), custom: true };
  } catch {}
  return { list: DEFAULT_GENRES, custom: false };
}

export const cleanGenre = (g: string) => cleanText(g, MAX_GENRE_LENGTH);

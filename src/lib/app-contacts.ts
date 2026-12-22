import "server-only";
import { fail } from "@/lib/api-v1";
import { atLeast } from "@/lib/account-members";
import type { User } from "@/lib/db";

/**
 * The app's Contacts and Activity routes (board #560, spec contacts-activity v2): the input each route accepts, read
 * strictly, and the one list of fields each answer carries. The desk always comes from appDesk (the signed-in
 * session plus a fresh membership check), never from the request. Every field list here is the whole answer: a test
 * checks no route sends a key that isn't listed, so a column added to a query can't reach the app by accident.
 */

/** Contacts per page, and the furthest a page may start. */
export const PEOPLE_PAGE = 100;
export const PEOPLE_MAX_OFFSET = 2000;
/** A contact's tracks per page, and the furthest a page may start (contactHistory keeps at most MAX_TRACKS). */
export const CONTACT_TRACK_PAGE = 50;
export const CONTACT_TRACK_MAX_OFFSET = 950;
/** Activity entries per page, and the furthest a page may start. */
export const ACTIVITY_PAGE = 50;
export const ACTIVITY_MAX_OFFSET = 1000;
/** Message text in a list is cut to this many characters, never inside an emoji. */
export const PREVIEW_CHARS = 280;
/** The longest search the list takes. */
export const SEARCH_MAX = 100;
/** Reads a person may make of these routes in a minute (an app that refreshes often stays well under it). */
export const READS_PER_MINUTE = 120;
/** A note's longest text, as on the website. */
export const NOTE_MAX = 4000;

/** The app's names for the website's filter keys (filters.ts SHOWS). Anything else is refused. */
export const SHOW_KEYS = { everyone: "all", verified: "verified", messages: "messages", blocked: "blocked" } as const;
export const FROM_KEYS = { all: "all", them: "them", you: "you" } as const;
/** The app's names for the website's Activity views (activity-log.ts). */
export const VIEW_KEYS = { mine: "you", all: "all", decisions: "decisions", sent: "signals", arrivals: "intake" } as const;

/** Every field each answer may carry, by where it sits. The no-extra-fields test reads these. */
export const FIELDS = {
  list: ["readout", "people", "more"],
  readout: ["tracks", "people", "keptOrReplied"],
  person: ["id", "name", "email", "verified", "blocked", "tracks", "lastSentAt"],
  messages: ["messages"],
  message: ["id", "contactId", "name", "text", "at", "mine", "track"],
  messageTrack: ["id", "title"],
  contactPage: ["contact", "readout", "conversation", "olderMessages", "tracks", "moreTracks", "canBlock"],
  contact: ["id", "name", "email", "verified", "blocked", "blockedAt", "since", "firstSent", "lastSent"],
  contactReadout: ["sent", "kept", "downloaded"],
  line: ["id", "kind", "text", "at", "track"],
  contactTrack: ["id", "title", "callout", "sentAt", "listened", "decision", "deleted"],
  activity: ["entries", "more", "teammate"],
  entry: ["what", "title", "trackId", "contactId", "who", "at", "deleted"],
  who: ["kind", "name"],
} as const;

type Picked<K extends string> = { [k in K]?: unknown };

/** Builds an answer object with only the listed keys, in that order. */
export function only<K extends string>(keys: readonly K[], from: Picked<K>): Record<K, unknown> {
  const out = {} as Record<K, unknown>;
  for (const k of keys) out[k] = from[k] ?? null;
  return out;
}

/** A query value from a fixed map, or the default when it's missing; anything else is a 400. */
export function pickKey<M extends Record<string, string>>(map: M, raw: string | null, fallback: keyof M): M[keyof M] | Response {
  if (raw === null || raw === "") return map[fallback];
  return Object.hasOwn(map, raw) ? map[raw as keyof M] : fail("Check the filter.", 400);
}

/** A page start: digits only, at most `max`; missing is 0, anything else is a 400. */
export function pickOffset(raw: string | null, max: number): number | Response {
  if (raw === null || raw === "") return 0;
  if (!/^\d{1,6}$/.test(raw)) return fail("Check the page.", 400);
  const n = Number(raw);
  return n > max ? fail("Check the page.", 400) : n;
}

/** A search: trimmed and cut to SEARCH_MAX characters (bound through likeContains by the query). */
export const pickSearch = (raw: string | null) => (raw ?? "").trim().slice(0, SEARCH_MAX);

/** A record id from the path: digits only, no leading zero, at most 12; anything else is 0, which is never found. */
export const pickId = (raw: string) => (/^[1-9]\d{0,11}$/.test(raw) ? Number(raw) : 0);

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

/** Text for a list row: at most PREVIEW_CHARS characters, cut between whole characters (an emoji is never split). The app adds its own ellipsis. */
export function preview(text: string) {
  const parts = Array.from(graphemes.segment(text), (g) => g.segment);
  return parts.length <= PREVIEW_CHARS ? text : parts.slice(0, PREVIEW_CHARS).join("");
}

/** Epoch milliseconds, or null. */
export const ms = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Only the owner and A&R / Admins may block; the role comes from appDesk, read fresh on the server. */
export const canBlock = (u: Pick<User, "role">) => atLeast(u.role, "admin");

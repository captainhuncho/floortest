import "server-only";

/**
 * Making a callout and saving its settings: the one set of rules the website's form and the app's API both use, so
 * the two can never drift. The desk always comes from the session (`u`), never from the request.
 */
import { cleanLines, cleanText } from "./clean-text";
import { addCollection, canCapCallouts, routeToCollection } from "@/lib/desk";
import { asPerson, now, q, type User } from "@/lib/db";
import { cleanGenre, MAX_COLLECTION_GENRES } from "@/lib/plans";
import { switchOn } from "@/lib/switches";
import { audit } from "@/lib/audit";
import { sendReopenAlerts } from "@/lib/reopen";

export const CALLOUT_NAME_MAX = 60;
export const WANTED_MAX = 120;
export const VIBE_MAX = 200;
export const STOP_AT_MAX = 100_000;
/** The widest real timezone offsets are UTC-12 and UTC+14. */
export const TZ_OFFSET_MAX = 14 * 60;

/** A timezone offset in whole minutes within ±14 hours; anything else counts as 0 (UTC). */
export const tzOffset = (raw: unknown) => {
  const n = Number(raw);
  return Number.isInteger(n) && Math.abs(n) <= TZ_OFFSET_MAX ? n : 0;
};

type Desk = Pick<User, "id" | "actor_id" | "role" | "plan" | "active_collection_id">;

/** Everything the settings form saves. The whole form is saved each time: an empty value clears that setting. */
export type CalloutSettings = {
  name: string;
  /** "YYYY-MM-DD": open through the end of that day in the receiver's timezone. Anything else means no close date. */
  closesOn: string;
  /** The receiver's offset in minutes, as the browser's tz field sends it. */
  tzOffsetMinutes: number;
  stopAt: unknown;
  wanted: string;
  bpmMin: unknown;
  bpmMax: unknown;
  vibe: string;
  genres: unknown;
  sharePrivately: boolean;
};

export const calloutName = (raw: unknown) => cleanText(raw, CALLOUT_NAME_MAX);

/** Makes a callout and returns its id, or null for a blank name. "Receiving" is routing: an owner or admin power, ignored for a member. */
export async function createCallout(u: Desk & Pick<User, "handle">, rawName: unknown, receiving: boolean): Promise<{ id: number; routed: boolean } | null> {
  const name = calloutName(rawName);
  if (!name) return null;
  // No cap on callouts (owner, 16 Nov).
  const id = await addCollection(u.id, name);
  await audit(u.id, "collection_created", name);
  let routed = false;
  if (receiving && (await routeToCollection(u, id))) {
    routed = true;
    await audit(u.id, "collection_activated", name);
    await sendReopenAlerts(u.id, { inRequest: true });
  }
  return { id, routed };
}

const bpm = (raw: unknown) => {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Math.round(Number(raw));
  return n >= 40 && n <= 250 ? n : null;
};

/** Cleaned, duplicates dropped, the first MAX_COLLECTION_GENRES kept; anything that isn't a list of words is none. */
export function calloutGenres(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((g) => typeof g === "string").map(cleanGenre).filter(Boolean))].slice(0, MAX_COLLECTION_GENRES);
}

/** Saves the settings of one of the desk's own callouts. False when it isn't theirs (same answer as a missing one). */
export async function saveCalloutSettings(u: Desk, id: number, s: CalloutSettings): Promise<boolean> {
  // Every collection and track query below runs as the person (B8); switches and the audit log are the app's own.
  const asMe = <T,>(fn: () => Promise<T>) => asPerson(u.actor_id, fn);
  if (!Number.isSafeInteger(id)) return false;
  const c = await asMe(() => q.get<{ id: number; name: string; closes_at: number | null; max_tracks: number | null }>(
    "SELECT id, name, closes_at, max_tracks FROM collections WHERE id = ? AND user_id = ?", id, u.id,
  ));
  if (!c) return false;
  const sharing = await switchOn("sharing");
  const name = calloutName(s.name);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(s.closesOn) ? Date.parse(`${s.closesOn}T23:59:59Z`) : Number.NaN;
  const closesAt = Number.isFinite(day) ? day + tzOffset(s.tzOffsetMinutes) * 60_000 : null;
  // The brief keeps its line breaks; every other control or hidden character goes.
  const text = (v: string, max: number) => cleanLines(v, max);
  let [lo, hi] = [bpm(s.bpmMin), bpm(s.bpmMax)];
  if (lo && hi && lo > hi) [lo, hi] = [hi, lo];
  const genres = calloutGenres(s.genres);
  await asMe(() => q.run(
    `UPDATE collections SET name = COALESCE(NULLIF(?, ''), name), closes_at = ?, brief_wanted = ?, bpm_min = ?, bpm_max = ?, brief_note = ?, genres = ?, allow_sharing = ?
     WHERE id = ? AND user_id = ?`,
    name,
    closesAt,
    text(s.wanted, WANTED_MAX),
    lo,
    hi,
    text(s.vibe, VIBE_MAX),
    genres.length ? JSON.stringify(genres) : "",
    // Sharing privately can only be on while the sharing switch is on; otherwise it is always saved off.
    sharing && s.sharePrivately ? 1 : 0,
    id,
    u.id,
  ));
  // What changed that decides whether the link takes tracks, named in the log (who did it shows beside it).
  const changes: string[] = [];
  if ((c.closes_at ?? null) !== closesAt) changes.push(closesAt ? `closes ${new Date(closesAt).toISOString().slice(0, 10)}` : "no close date");
  // Pro/Team track cap. Re-checked on every save: raising or clearing it reopens a full callout.
  if (canCapCallouts(u.plan)) {
    const raw = s.stopAt;
    const n = Math.round(Number(raw));
    const max = raw !== null && raw !== undefined && raw !== "" && n >= 1 && n <= STOP_AT_MAX ? n : null;
    if ((c.max_tracks ?? null) !== max) changes.push(max ? `cap ${max} tracks` : "no cap");
    const received = Number((await asMe(() => q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM tracks WHERE collection_id = ? AND user_id = ? AND deleted_at IS NULL", id, u.id)))?.n ?? 0);
    await asMe(() => q.run("UPDATE collections SET max_tracks = ?, full_at = CASE WHEN ? THEN COALESCE(full_at, ?) ELSE NULL END WHERE id = ? AND user_id = ?", max, !!max && received >= max, now(), id, u.id));
  }
  await audit(u.id, "collection_updated", changes.length ? `${name || c.name}: ${changes.join(", ")}` : name || c.name);
  // A new closing date or a raised cap can reopen the link: senders who asked to hear about it get their email.
  if (u.active_collection_id === id) await sendReopenAlerts(u.id, { inRequest: true });
  return true;
}

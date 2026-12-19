import { isClosed } from "./desk";

/** The Floor's catch-up rules (new design, 19 Dec), the same as the phone app's (FloorHome.swift). Pure, so they are tested. */
const DAY_MS = 86_400_000;
/** The desk aims to decide within 7 days of a track arriving; past that it counts in its own row. */
export const STALE_DAYS = 7;

export type Waiting = { total: number; stale: number; known: number; seconds: number };
export type OpenCallout = { id: number; name: string; closes_at: number | null; full_at: number | null };

const dayKey = (ts: number, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(ts);

/** The calendar day after `ts`, without adding 24 hours (a clock change makes one day 23 or 25 hours long). */
function nextDayKey(ts: number, tz: string) {
  const [y, m, d] = dayKey(ts, tz).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export const weekday = (ts: number, tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "long" }).format(ts);
export const dayMonth = (ts: number, tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "long" }).format(ts);

function closingDay(closesAt: number, at: number, tz: string) {
  const day = dayKey(closesAt, tz);
  if (day === dayKey(at, tz)) return "today";
  return day === nextDayKey(at, tz) ? "tomorrow" : weekday(closesAt, tz);
}

/** "closes Friday" for a callout that is open and closes within a week; null for any other. */
export function closesSoon(c: OpenCallout | undefined, at: number, tz: string): string | null {
  if (!c?.closes_at || isClosed(c, at) || Number(c.closes_at) - at > STALE_DAYS * DAY_MS) return null;
  return `closes ${closingDay(Number(c.closes_at), at, tz)}`;
}

/** The line under the link: which callout it feeds and until when. Null once that callout has closed: the Floor says so above. */
export function calloutLine(c: OpenCallout | undefined, at: number, tz: string): string | null {
  if (c && isClosed(c, at)) return null;
  if (!c) return "No callout yet. Senders reach your desk.";
  if (!c.closes_at) return c.name;
  const day = closingDay(Number(c.closes_at), at, tz);
  if (day === "today") return `${c.name} closes today`;
  return `${c.name} open until ${Number(c.closes_at) - at <= STALE_DAYS * DAY_MS ? day : dayMonth(Number(c.closes_at), tz)}`;
}

/** Minutes to hear everything waiting, only when every length is known. */
export function minutesToListen(w: Waiting): number | null {
  if (!w.total || w.known !== w.total) return null;
  return Math.max(1, Math.round(w.seconds / 60));
}

/** The callout with the most new tracks; a tie goes to the first by name. */
export function mostNew<T extends { id: number; name: string }>(callouts: T[], fresh: Map<number, number>): { callout: T; n: number } | null {
  const [top] = callouts
    .map((callout) => ({ callout, n: fresh.get(Number(callout.id)) ?? 0 }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.callout.name.localeCompare(b.callout.name));
  return top ?? null;
}

export function greetingFor(hour: number) {
  if (hour < 5) return "Late night";
  if (hour < 12) return "Morning";
  return hour < 18 ? "Afternoon" : "Evening";
}

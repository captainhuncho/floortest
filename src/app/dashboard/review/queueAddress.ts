/**
 * The Review Queue's address: which tab, search and filters are on. Everything a person picks lives here, so a link or
 * a reload shows the same list, and the page (server) and the search and Filters (browser) agree on the names.
 */
export const QUEUE = "/dashboard/review";

/** What narrows the list, beside its tab. */
export const NARROWS = ["c", "genre", "type", "bpm", "sender", "verified"] as const;
export type Narrow = (typeof NARROWS)[number];

/** The parts an address keeps when something else in it changes. The open track (t) and the layout (full) never carry over. */
const KEPT = ["s", "q", "old", ...NARROWS] as const;
export type QueueParams = Partial<Record<(typeof KEPT)[number], string>>;

/** The list's address with `patch` over what is already on; an empty value takes that part out. */
export function queueHref(now: QueueParams, patch: QueueParams = {}): string {
  const p = new URLSearchParams({ view: "list" });
  const next = { ...now, ...patch };
  for (const k of KEPT) if (next[k]) p.set(k, next[k]);
  return `${QUEUE}?${p}`;
}

/** The kept parts of the address in the browser's bar. */
export function queueParams(p: { get: (k: string) => string | null }): QueueParams {
  return Object.fromEntries(KEPT.map((k) => [k, p.get(k) ?? ""]).filter(([, v]) => v));
}

/** How many filters are on (the tab and the search aside). */
export const narrowedBy = (p: QueueParams): number => NARROWS.filter((k) => p[k]).length;

/** Asks the page to open its Filters sheet: the button sits in the top bar on a laptop, the sheet on the page. */
export const OPEN_FILTERS = "ft:queue-filters";

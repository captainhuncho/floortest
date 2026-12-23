import type { ListRow } from "../list/ListRows";
import type { Cue } from "@/lib/cues";

/** One track of the Review Queue, as the table, the playing panel, the track menu and its sheets show it. */
export type QueueRow = ListRow & {
  genre: string | null;
  bpm: number | null;
  key: string | null;
  callout: { id: number; name: string } | null;
  folder: { id: string; title: string } | null;
  /** False: the sender asked to be asked before it is played out. */
  okToPlay: boolean;
  /** Whole days until its file goes; null when it stays until the desk deletes it. */
  daysLeft: number | null;
  /** The signed-in person made the decision. */
  mine: boolean;
  playedOut: boolean;
  /** Anyone on the team put it on the shortlist. */
  shortlisted: boolean;
  /** The day the desk asked its sender for stems. */
  stemsAsked?: string | null;
  energy: number | null;
  cues: Cue[];
  /** Sent, listened and decided, each with its day. */
  history: [string, string][];
};

/** What the signed-in person and this desk may do with a track. The server checks each one again. */
export type QueueCan = {
  /** Owner and A&R / Admin: delete tracks, and block a sender while reporting. */
  manage: boolean;
  /** A DJ desk's owner and A&R / Admin: tell a sender their track was played out. */
  playOut: boolean;
  /** The account has a team: comments and the shortlist. */
  team: boolean;
  stems: boolean;
  /** The comments and stems windows, which read through actions: off while staff view someone's desk, where every action is refused. */
  windows: boolean;
};

/** Columns that sort. Pressing one goes up, then down, then back to the list's own order. */
export const SORTS = ["title", "genre", "bpm", "time"] as const;
export type SortKey = (typeof SORTS)[number];
export type Sort = { key: SortKey; down: boolean } | null;

export const nextSort = (now: Sort, key: SortKey): Sort => (now?.key !== key ? { key, down: false } : now.down ? null : { key, down: true });

const VALUE: Record<SortKey, (r: QueueRow) => string | number | null> = {
  title: (r) => r.title,
  genre: (r) => r.genre || null,
  bpm: (r) => r.bpm,
  time: (r) => r.duration,
};

/** The rows in the chosen order. Tracks without that detail come last either way; ties keep the list's own order. */
export function sortRows(rows: QueueRow[], sort: Sort): QueueRow[] {
  if (!sort) return rows;
  const value = VALUE[sort.key];
  return rows.toSorted((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const up = typeof x === "string" ? x.localeCompare(String(y), undefined, { sensitivity: "base", numeric: true }) : x - Number(y);
    return sort.down ? -up : up;
  });
}

/** "Later": those tracks wait at the end, in the order they were put off. */
export function laterLast(rows: QueueRow[], later: readonly number[]): QueueRow[] {
  if (!later.length) return rows;
  const put = later.flatMap((id) => rows.find((r) => r.id === id) ?? []);
  return [...rows.filter((r) => !later.includes(r.id)), ...put];
}

/** The full picture behind a row's small one. */
export const bigCover = (url: string): string => url.replace("&size=thumb", "");

/** What pressing Download says: the file is only starting, and its sender is told once it has gone out. A copy added from Projects has no sender to tell. */
export const downloadedWords = (r: Pick<QueueRow, "title" | "canReply">) => `Downloading ${r.title}.${r.canReply === false ? "" : " The sender is told when it finishes."}`;
/** Several at once. `copies`: how many came from Projects, with no sender to tell. The second sentence stays while any of them has one (owner, 20 Dec). */
export const downloadedCount = (n: number, copies: number) =>
  `Downloading ${n} track${n === 1 ? "" : "s"}.${copies >= n ? "" : n === 1 ? " The sender is told when it finishes." : " The senders are told as each one finishes."}`;

/** When the file goes, in the desk's words. */
export function keepsWords(decision: QueueRow["decision"], daysLeft: number | null): string {
  if (decision === "kept" || daysLeft === null) return "Kept until you delete it";
  const when = `Deletes in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`;
  return decision ? when : `${when} unless you keep it`;
}

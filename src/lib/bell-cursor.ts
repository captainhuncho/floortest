/**
 * Where a page of the bell's history ends: the last row's time, its source and its id. Rows are ordered newest
 * first, then by source letter, then by id, all descending, so every row has one place and paging never skips or
 * repeats one, even when many share a time (owner, 8 Dec: full history).
 *
 * Sources: a announcements, e track events, l share-link activity, m link moves, p plays on the owner's listen links,
 * r access requests, s shared with you.
 */
export type BellCursor = { at: number; ns: string; id: number };

const SOURCES = /^[aelmnprs]$/;

export const cursorText = (c: BellCursor) => `${c.at}.${c.ns}.${c.id}`;

/** A `before` value from a caller: absent is null, a well-formed cursor is parsed, anything else is undefined. */
export function parseCursor(raw: string | null): BellCursor | null | undefined {
  if (raw === null) return null;
  const m = /^(\d{1,16})\.([a-z])\.(\d{1,16})$/.exec(raw);
  if (!m || !SOURCES.test(m[2])) return undefined;
  const at = Number(m[1]);
  const id = Number(m[3]);
  return Number.isSafeInteger(at) && Number.isSafeInteger(id) ? { at, ns: m[2], id } : undefined;
}

/** True when a row of source `ns` comes after the cursor in the bell's order (so it belongs on a later page). */
export function isOlder(c: BellCursor | null, ns: string, at: number, id: number) {
  if (!c) return true;
  if (at !== c.at) return at < c.at;
  if (ns !== c.ns) return ns < c.ns;
  return id < c.id;
}

/**
 * The same test as SQL for one source's query: column names are fixed by the caller, values are bound parameters.
 * Rows at the cursor's time count as older when their source sorts below the cursor's, or, in the same source, when
 * their id is lower.
 */
export function olderSql(c: BellCursor | null, ns: string, atCol: string, idCol: string): [string, number[]] {
  if (!c) return ["TRUE", []];
  if (ns < c.ns) return [`${atCol} <= ?`, [c.at]];
  if (ns > c.ns) return [`${atCol} < ?`, [c.at]];
  return [`(${atCol} < ? OR (${atCol} = ? AND ${idCol} < ?))`, [c.at, c.at, c.id]];
}

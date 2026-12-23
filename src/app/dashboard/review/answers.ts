import type { Decision } from "@/lib/db";
import type { QueueRow } from "./queueRow";

/**
 * A track an Undo brings back before the server's list has it again: its row, the ids of the list it left (its place),
 * that list's address (another tab or search never shows it) and the answer taken back.
 */
export type Returned = { row: QueueRow; order: number[]; list: string; from: Decision };
/** An answer shown before the server's own list has it. `save` is its save's number while that runs, then null. */
type Answer = { decision: Decision | null; save: number | null; returned?: Returned };
/** The answers shown over the server's rows, by track. */
export type Answers = Readonly<Record<number, Answer>>;

const without = (all: Answers, gone: (id: number, a: Answer) => boolean): Answers => Object.fromEntries(Object.entries(all).filter(([id, a]) => !gone(Number(id), a)));

/** Shows an answer on these tracks while save number `save` runs; null stays until the server's next list. */
export const answered = (all: Answers, ids: number[], decision: Decision | null, save: number | null, returned?: Returned): Answers => ({
  ...all,
  ...Object.fromEntries(ids.map((id) => [id, { decision, save, ...(returned && { returned }) }])),
});

/** That save worked: its answers stay until the server's next list. One given since, with its own save, is left alone. */
export const savedAnswers = (all: Answers, save: number): Answers => Object.fromEntries(Object.entries(all).map(([id, a]) => [id, a.save === save ? { ...a, save: null } : a]));

/** That save didn't work: its answers go, and the server's own rows count again. One given since is left alone. */
export const droppedAnswers = (all: Answers, save: number): Answers => without(all, (_, a) => a.save === save);

/** A fresh list came from the server. It has every answer whose save has ended; the rest are still on their way. */
export const onFreshList = (all: Answers): Answers => without(all, (_, a) => a.save === null);

/** The tracks an Undo brought back that this list's rows don't have yet. */
const returning = (all: Answers, rows: QueueRow[], list: string) =>
  Object.values(all).flatMap(({ decision, returned }) => (returned?.list === list && !rows.some((r) => r.id === returned.row.id) ? [{ ...returned, decision }] : []));

/** The server's rows with those tracks in their old places. */
export const withReturned = (rows: QueueRow[], all: Answers, list: string): QueueRow[] =>
  returning(all, rows, list).reduce((now, { row, order }) => {
    const at = now.findIndex((r) => order.indexOf(r.id) > order.indexOf(row.id));
    return at < 0 ? [...now, row] : [...now.slice(0, at), row, ...now.slice(at)];
  }, rows);

/** The tabs' counts with those tracks counted where they are again. */
export const withReturnedCounts = <T extends { key: string; count: number }>(tabs: T[], rows: QueueRow[], all: Answers, list: string): T[] => {
  const back = returning(all, rows, list);
  if (!back.length) return tabs;
  return tabs.map((t) => ({ ...t, count: t.count + back.filter((b) => (b.decision ?? "review") === t.key).length - back.filter((b) => b.from === t.key).length }));
};

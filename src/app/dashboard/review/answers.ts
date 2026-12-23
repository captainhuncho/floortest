import type { Decision } from "@/lib/db";

/** An answer shown before the server's own list has it. `save` is its save's number while that runs, then null. */
type Answer = { decision: Decision | null; save: number | null };
/** The answers shown over the server's rows, by track. */
export type Answers = Readonly<Record<number, Answer>>;

const without = (all: Answers, gone: (id: number, a: Answer) => boolean): Answers => Object.fromEntries(Object.entries(all).filter(([id, a]) => !gone(Number(id), a)));

/** Shows an answer on these tracks while save number `save` runs; null stays until the server's next list. */
export const answered = (all: Answers, ids: number[], decision: Decision | null, save: number | null): Answers => ({ ...all, ...Object.fromEntries(ids.map((id) => [id, { decision, save }])) });

/** That save worked: its answers stay until the server's next list. One given since, with its own save, is left alone. */
export const savedAnswers = (all: Answers, save: number): Answers => Object.fromEntries(Object.entries(all).map(([id, a]) => [id, a.save === save ? { ...a, save: null } : a]));

/** That save didn't work: its answers go, and the server's own rows count again. One given since is left alone. */
export const droppedAnswers = (all: Answers, save: number): Answers => without(all, (_, a) => a.save === save);

/** A fresh list came from the server. It has every answer whose save has ended; the rest are still on their way. */
export const onFreshList = (all: Answers): Answers => without(all, (_, a) => a.save === null);

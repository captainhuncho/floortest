import { test } from "node:test";
import assert from "node:assert/strict";
import { answered, droppedAnswers, onFreshList, savedAnswers, withReturned, withReturnedCounts, type Answers } from "../src/app/dashboard/review/answers";
import type { QueueRow } from "../src/app/dashboard/review/queueRow";

// What the Review Queue shows between a press and the server's own list: each answer stays until its own save has ended.

test("a fresh list keeps the answer still being saved and lets the saved one go", () => {
  const first = answered({}, [1], "kept", 1);
  const both = answered(first, [2], "passed", 2);
  const fresh = onFreshList(savedAnswers(both, 1));
  assert.deepEqual(fresh, { 2: { decision: "passed", save: 2 } });
  assert.deepEqual(onFreshList(savedAnswers(fresh, 2)), {});
});

test("a save that fails takes back its own answers only", () => {
  const all = answered(answered({}, [1, 2], "kept", 1), [3], "passed", 2);
  assert.deepEqual(droppedAnswers(all, 1), { 3: { decision: "passed", save: 2 } });
});

test("a track answered again: the older save's end, good or bad, leaves the newer answer alone", () => {
  const again = answered(answered({}, [1], "kept", 1), [1], "passed", 2);
  assert.deepEqual(savedAnswers(again, 1), again);
  assert.deepEqual(droppedAnswers(again, 1), again);
});

test("back to Needs review is an answer too", () => {
  assert.deepEqual(onFreshList(answered({}, [1], null, 1)), { 1: { decision: null, save: 1 } });
});

const row = (id: number) => ({ id }) as QueueRow;
const ids = (rows: QueueRow[]) => rows.map((r) => r.id);
/** Track `id` was kept out of a list that ran in `order`, then taken back by save number `save`. */
const undone = (all: Answers, id: number, order: number[], save: number, list = "review") => answered(all, [id], null, save, { row: row(id), order, list, from: "kept" });

test("Undo: the track is back in its old place before the server's list has it, and only once after", () => {
  const rows = [row(1), row(3)];
  const all = undone({}, 2, [1, 2, 3], 1);
  assert.deepEqual(ids(withReturned(rows, all, "review")), [1, 2, 3]);
  assert.deepEqual(ids(withReturned([row(1), row(2), row(3)], all, "review")), [1, 2, 3]);
  assert.deepEqual(ids(withReturned(rows, undone({}, 4, [1, 3, 4], 1), "review")), [1, 3, 4]);
  assert.deepEqual(ids(rows), [1, 3]);
});

test("two Undos, either way round: both tracks are back in their old places", () => {
  // 1 was kept first, out of 1 2 3; then 2, out of 2 3.
  const first = undone({}, 1, [1, 2, 3], 3);
  assert.deepEqual(ids(withReturned([row(3)], undone(first, 2, [2, 3], 4), "review")), [1, 2, 3]);
  assert.deepEqual(ids(withReturned([row(3)], undone(undone({}, 2, [2, 3], 3), 1, [1, 2, 3], 4), "review")), [1, 2, 3]);
});

test("Undo: another tab or search doesn't show the track", () => {
  assert.deepEqual(ids(withReturned([row(1)], undone({}, 2, [1, 2], 1), "kept")), [1]);
});

test("Undo refused, or the track decided again: it leaves again", () => {
  const all = undone({}, 2, [1, 2], 1);
  assert.deepEqual(ids(withReturned([row(1)], droppedAnswers(all, 1), "review")), [1]);
  assert.deepEqual(ids(withReturned([row(1)], answered(all, [2], "passed", 2), "review")), [1]);
});

test("Undo: another answer's fresh list doesn't take the track away while its own save runs", () => {
  const waiting = onFreshList(undone({}, 2, [1, 2], 1));
  assert.deepEqual(ids(withReturned([row(1)], waiting, "review")), [1, 2]);
  assert.deepEqual(ids(withReturned([row(1)], savedAnswers(waiting, 1), "review")), [1, 2]);
  assert.deepEqual(onFreshList(savedAnswers(waiting, 1)), {});
});

test("Undo: the tabs count the track where it is again, until the server's list has it", () => {
  const tabs = [["review", 1], ["kept", 4], ["passed", 0], ["all", 5]].map(([key, count]) => ({ key: String(key), count: Number(count) }));
  const all = undone({}, 2, [1, 2], 1);
  assert.deepEqual(withReturnedCounts(tabs, [row(1)], all, "review").map((t) => t.count), [2, 3, 0, 5]);
  assert.equal(withReturnedCounts(tabs, [row(1), row(2)], all, "review"), tabs);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { answered, droppedAnswers, onFreshList, savedAnswers } from "../src/app/dashboard/review/answers";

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

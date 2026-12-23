import { test } from "node:test";
import assert from "node:assert/strict";
import { bringBack, leaveOut } from "../src/lib/play-queue";

// What follows the playing track, as the Review Queue takes answered tracks out and puts them back after an Undo.

const queue = (...ids: number[]) => ids.map((id) => ({ id, fromQueue: "review" }));
const ids = (list: { id: number }[]) => list.map((t) => t.id);

test("an answered track leaves what follows, in a new list", () => {
  const list = queue(1, 2, 3);
  assert.deepEqual(ids(leaveOut(list, [2], 1)), [1, 3]);
  assert.deepEqual(ids(list), [1, 2, 3]);
});

test("the loaded track is never taken out, and an unknown id changes nothing", () => {
  const list = queue(1, 2, 3);
  assert.equal(leaveOut(list, [1], 1), list);
  assert.equal(leaveOut(list, [9], 1), list);
  assert.deepEqual(ids(leaveOut(list, [1, 2], 1)), [1, 3]);
});

test("a list started anywhere else keeps its answered tracks, and takes none in", () => {
  const list: { id: number; fromQueue?: string }[] = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.equal(leaveOut(list, [2], 1), list);
  assert.equal(bringBack(list, { id: 4, fromQueue: "review" }, [1, 2, 3, 4]), list);
});

test("a track comes back in its place, once", () => {
  const track = queue(2)[0];
  assert.deepEqual(ids(bringBack(queue(1, 3), track, [1, 2, 3])), [1, 2, 3]);
  assert.deepEqual(ids(bringBack(queue(2, 3), queue(1)[0], [1, 2, 3])), [1, 2, 3]);
  assert.deepEqual(ids(bringBack(queue(1, 2), queue(3)[0], [1, 2, 3])), [1, 2, 3]);
  const list = queue(1, 2);
  assert.equal(bringBack(list, track, [1, 2]), list);
});

test("a track listed on another tab stays out of what follows", () => {
  const list = queue(1, 3);
  assert.equal(bringBack(list, { id: 2, fromQueue: "kept" }, [1, 2, 3]), list);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { inTurn } from "../src/lib/in-turn";

/** A save that waits until it is let go. */
const slow = (sent: string[], name: string) => {
  let finish = () => {};
  const wait = new Promise<void>((done) => (finish = done));
  return { finish, save: () => (sent.push(name), wait.then(() => name)) };
};
const settle = () => new Promise((done) => setTimeout(done, 0));

test("inTurn: a track's saves are sent in the order pressed, each after the one before", async () => {
  const sent: string[] = [];
  const [keep, pass, clear] = ["keep", "pass", "clear"].map((name) => slow(sent, name));
  const all = [keep, pass, clear].map((s) => inTurn(1, s.save));
  assert.deepEqual(sent, ["keep"], "the first goes at once");
  clear.finish();
  await settle();
  assert.deepEqual(sent, ["keep"], "nothing passes it");
  keep.finish();
  await settle();
  assert.deepEqual(sent, ["keep", "pass"]);
  pass.finish();
  assert.deepEqual(await Promise.all(all), ["keep", "pass", "clear"]);
  assert.deepEqual(sent, ["keep", "pass", "clear"]);
});

test("inTurn: another track doesn't wait", async () => {
  const sent: string[] = [];
  const held = slow(sent, "one");
  const one = inTurn(1, held.save);
  assert.equal(await inTurn(2, async () => (sent.push("two"), "two")), "two");
  assert.deepEqual(sent, ["one", "two"]);
  held.finish();
  await one;
});

test("inTurn: a save that fails tells its own caller, and the next one still goes", async () => {
  const failed = inTurn(1, async () => {
    throw new Error("offline");
  });
  const next = inTurn(1, async () => "sent");
  await assert.rejects(failed, /offline/);
  assert.equal(await next, "sent");
  // Nothing left on its way: the next goes at once.
  await settle();
  let sent = false;
  const after = inTurn(1, async () => void (sent = true));
  assert.equal(sent, true);
  await after;
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sendDoneOnce } from "../src/lib/send-done";

// 26 Nov: the send form's done effect called router.refresh() whenever it re-ran while phase was "done", and on the
// dashboard each refresh hands the form a new `account` object, which re-runs the effect: an endless refresh loop
// (~67k requests from one tab). The finish step must run once per send.

/**
 * Plays SubmitForm's done effect the way React does: it re-runs only when an input changes (Object.is), and on the
 * dashboard every refresh hands the form a NEW `account` object. Counts what the effect body does.
 */
function form() {
  const handled = { current: false };
  const counts = { refreshes: 0, draftsCleared: 0, onSent: 0 };
  let prev: unknown[] | null = null;
  const onSent = () => counts.onSent++;
  const effect = (account: { name: string; email: string }, phase: string) => {
    if (!sendDoneOnce(handled, phase)) return;
    if (account) counts.refreshes++;
    counts.draftsCleared++;
    onSent();
  };
  const render = (phase: string) => {
    const account = { name: "Max", email: "max@example.test" }; // new object every render, as after router.refresh()
    const deps = [account, phase];
    if (!prev || deps.some((d, i) => !Object.is(d, prev![i]))) effect(account, phase);
    prev = deps;
  };
  return { render, refreshes: () => counts.refreshes, counts };
}

test("re-rendered with a NEW account object each time: exactly one refresh, one draft clear, one onSent", () => {
  const f = form();
  f.render("uploading");
  for (let i = 0; i < 50; i++) f.render("done");
  assert.deepEqual(f.counts, { refreshes: 1, draftsCleared: 1, onSent: 1 });
});

test("a send that finishes refreshes once, however many refreshes re-render the form", () => {
  const f = form();
  f.render("idle");
  f.render("uploading");
  for (let i = 0; i < 50; i++) f.render("done");
  assert.equal(f.refreshes(), 1);
});

test("send another: the next send finishes, and refreshes, once more", () => {
  const f = form();
  f.render("uploading");
  f.render("done");
  f.render("done");
  f.render("idle");
  f.render("uploading");
  f.render("done");
  f.render("done");
  assert.deepEqual(f.counts, { refreshes: 2, draftsCleared: 2, onSent: 2 });
});

test("nothing runs before the form is done", () => {
  const f = form();
  for (const p of ["idle", "uploading", "error", "idle"]) f.render(p);
  assert.equal(f.refreshes(), 0);
});

test("the send form's done effect goes through the once-per-send guard", () => {
  const src = readFileSync("src/app/[handle]/SubmitForm.tsx", "utf8");
  assert.match(src, /if \(!sendDoneOnce\(doneHandled, phase\)\) return;/);
  assert.doesNotMatch(src, /phase === "done"\) router\.refresh\(\)/, "no refresh straight off the phase");
});

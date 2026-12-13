import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cardState, heldLine, hours, lateAfter, scanRunSummary } from "../src/app/admin/jobs/state";

const H = 3_600_000;
const now = Date.UTC(2026, 11, 7, 12);

test("a frequent job's card uses its own window: 1 h for the virus check and the email queue, 26 h for daily jobs", () => {
  assert.equal(lateAfter("scan"), H);
  assert.equal(lateAfter("mail"), H);
  assert.equal(lateAfter("purge"), 26 * H);
  assert.equal(hours(lateAfter("scan")), "1 h");
});

test("an empty run 10 minutes ago keeps the card OK, even with an old run in the history", () => {
  // The latest run is what the card reads; the history (job_runs) skips empty runs and can be hours old.
  const s = cardState("scan", { at: now - 10 * 60_000, ms: 200, ok: true, result: "nothing held" }, now);
  assert.equal(s.state, "OK");
  assert.equal(s.late, false);
});

test("late, failed and never-run cards", () => {
  assert.equal(cardState("scan", { at: now - 2 * H, ms: 1, ok: true, result: null }, now).state, "Late");
  assert.equal(cardState("purge", { at: now - 2 * H, ms: 1, ok: true, result: null }, now).state, "OK");
  assert.equal(cardState("mail", { at: now - 60_000, ms: 1, ok: false, result: null }, now).state, "Failed");
  assert.equal(cardState("digest", null, now).state, "Not run yet");
  assert.equal(cardState("scan", { at: now - 30 * 60_000, ms: 1, ok: true, result: null }, now).used, 0.5);
});

test("the held-uploads card says how many uploads wait and since when", () => {
  assert.equal(heldLine({ count: 0, oldest: null }, now), "No uploads waiting for the virus check.");
  assert.equal(heldLine({ count: 1, oldest: now - 5 * 60_000 }, now), "1 upload waiting, oldest 5 min ago.");
  assert.equal(heldLine({ count: 9, oldest: now - 3 * H }, now), "9 uploads waiting, oldest 3 h ago.");
});

test("the Jobs page reads the latest runs and the held count, not the history alone", () => {
  const page = readFileSync(new URL("../src/app/admin/jobs/page.tsx", import.meta.url), "utf8");
  assert.match(page, /lastRuns\(\)/);
  assert.match(page, /heldUploadReasons\(\)/);
  assert.match(page, /cardState\(j, last, now\)/);
  assert.doesNotMatch(page, /LATE_AFTER_MS/);
});

test("an Ops scan result distinguishes saved records from refusals, expiry and work deferred by that run", () => {
  assert.equal(scanRunSummary({ delivered: 0, refused: 1, gaveUp: 2, waiting: 3 }), "0 saved · 1 refused · 2 expired · 3 deferred in this batch");
  assert.equal(scanRunSummary({ error: "Held uploads check failed" }), null);
});

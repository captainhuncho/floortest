import { test } from "node:test";
import assert from "node:assert/strict";
import { calloutLine, closesSoon, greetingFor, minutesToListen, mostNew } from "../src/lib/floor-week";

const DAY = 86_400_000;
// Monday 14 December 2026, 10:00 in Accra (UTC).
const at = Date.UTC(2026, 11, 14, 10);
const callout = (closes_at: number | null, full_at: number | null = null) => ({ id: 1, name: "Harmattan Callout", closes_at, full_at });

test("a callout closing within a week says the day, in the desk's time zone", () => {
  assert.equal(closesSoon(callout(at + 3_600_000), at, "UTC"), "closes today");
  assert.equal(closesSoon(callout(at + DAY), at, "UTC"), "closes tomorrow");
  assert.equal(closesSoon(callout(at + 4 * DAY), at, "UTC"), "closes Friday");
  // 23:30 UTC on Monday is already Tuesday in Lagos.
  assert.equal(closesSoon(callout(Date.UTC(2026, 11, 14, 23, 30)), at, "Africa/Lagos"), "closes tomorrow");
});

test("no closing row for a closed, full, undated or far-off callout", () => {
  for (const c of [undefined, callout(null), callout(at - 1), callout(at + DAY, at - 1), callout(at + 8 * DAY)]) assert.equal(closesSoon(c, at, "UTC"), null);
});

test("tomorrow holds across a clock change", () => {
  // London, Saturday 24 October 2026, 23:30 BST: the next day is 25 hours long.
  const saturday = Date.UTC(2026, 9, 24, 22, 30);
  assert.equal(closesSoon(callout(Date.UTC(2026, 9, 25, 23, 30)), saturday, "Europe/London"), "closes tomorrow");
});

test("the link says which callout it feeds", () => {
  assert.equal(calloutLine(undefined, at, "UTC"), "No callout yet. Senders reach your desk.");
  assert.equal(calloutLine(callout(at - 1), at, "UTC"), null, "a closed callout is not \"no callout\"");
  assert.equal(calloutLine(callout(null, at - 1), at, "UTC"), null);
  assert.equal(calloutLine(callout(null), at, "UTC"), "Harmattan Callout");
  assert.equal(calloutLine(callout(at + 3_600_000), at, "UTC"), "Harmattan Callout closes today");
  assert.equal(calloutLine(callout(at + 4 * DAY), at, "UTC"), "Harmattan Callout open until Friday");
  assert.equal(calloutLine(callout(at + 30 * DAY), at, "UTC"), "Harmattan Callout open until 13 January");
});

test("minutes show only when every length is known", () => {
  assert.equal(minutesToListen({ total: 0, stale: 0, known: 0, seconds: 0 }), null);
  assert.equal(minutesToListen({ total: 2, stale: 0, known: 1, seconds: 300 }), null);
  assert.equal(minutesToListen({ total: 1, stale: 0, known: 1, seconds: 10 }), 1);
  assert.equal(minutesToListen({ total: 4, stale: 1, known: 4, seconds: 1510 }), 25);
});

test("the banner is the callout with the most new tracks, or none", () => {
  const list = [{ id: 1, name: "Harmattan" }, { id: 2, name: "Afterhours" }, { id: 3, name: "Coast" }];
  assert.equal(mostNew(list, new Map()), null);
  assert.equal(mostNew(list, new Map([[9, 4]])), null, "not this desk's callout");
  assert.deepEqual(mostNew(list, new Map([[1, 2], [2, 2], [3, 1]])), { callout: list[1], n: 2 });
});

test("the greeting follows the hour", () => {
  assert.deepEqual([0, 4, 5, 11, 12, 17, 18, 23].map(greetingFor), ["Late night", "Late night", "Morning", "Morning", "Afternoon", "Afternoon", "Evening", "Evening"]);
});

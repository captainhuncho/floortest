import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { noticeTime, noticeWords } from "../src/app/dashboard/noticeWords";

// A throwaway local database for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-notice-words-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

// From the real rows (bellRows), so a change to their words there fails here.
test("a new track leads with its name and who sent it; every other notice keeps its words", async () => {
  const { bellRows } = await import("../src/lib/notifications");
  const ev = (id: number, over: object = {}) => ({ id, type: "submitted", track_id: id, created_at: id, title: "Low Tide", sender: "Esi Quaye", collection: null, send: null, ...over });
  const words = (over: object, more: ReturnType<typeof ev>[] = []) => noticeWords(bellRows([ev(9, over), ...more], 0)[0]);
  assert.deepEqual(words({}), { name: "Low Tide", line: "Esi Quaye sent a track", track: true });
  // A " · " could belong to the callout or to the sender's own name: the line stays whole.
  assert.equal(words({ collection: "Harmattan Callout" }).line, "from Esi Quaye · Harmattan Callout");
  assert.equal(words({ sender: "Esi · Quaye" }).line, "from Esi · Quaye");
  assert.deepEqual(words({ sender: "your projects" }), { name: "Low Tide", line: "from your projects", track: true });
  assert.deepEqual(words({ type: "expired" }), { name: "Auto-deleted: Low Tide", line: "Not kept within the retention period", track: false });
  assert.equal(words({ send: "b:x" }, [ev(8, { send: "b:x" })]).name, "2 new tracks from Esi Quaye");
  // An announcement that happens to start the same way is not a track.
  assert.equal(noticeWords({ id: "a1", title: "New track: pages", detail: "from today" }).track, false);
});

test("the time is short, and live alerts have none", () => {
  const hour = 3_600_000;
  assert.equal(noticeTime({ id: "paused", at: 0 }, hour), null);
  assert.equal(noticeTime({ id: "l12", at: 0 }, hour), "1h");
  assert.equal(noticeTime({ id: "e3", at: 0 }, 48 * hour), "2d");
  assert.equal(noticeTime({ id: "e3", at: 0 }, 1000), "just now");
});

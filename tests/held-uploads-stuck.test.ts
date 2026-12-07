import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// Held uploads that stop moving alert the admins (6 Dec: 9 Projects uploads waited for hours, every run "green").
process.env.DATA_DIR = testDataDir("ft-held-stuck-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;

const MIN = 60_000;

async function desk() {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES ('stuck@example.test', 'h', 'Stuck', 'stuckdesk', 'free', 'dj', 'UTC', ?, ?) RETURNING id",
    t, t,
  ))!.id);
}

async function held(receiver: number, id: string, heldAt: number) {
  const { q } = await import("../src/lib/db");
  await q.run(
    "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at) VALUES (?, ?, ?, '.wav', 4, '{}', 'owner', ?, ?)",
    id, receiver, `library/${receiver}/${id}.wav`, heldAt, heldAt,
  );
}

const stuckIncidents = async () => {
  const { q } = await import("../src/lib/db");
  return q.all<{ message: string; detail: string }>("SELECT message, detail FROM incidents WHERE message LIKE '%waited over an hour for the virus check' ORDER BY id");
};

test("an upload held over an hour alerts once; a fresh one doesn't; the alert doesn't repeat every run", async () => {
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const r = await desk();
  const at = Date.now();
  await held(r, "fresh1", at - 20 * MIN);
  // `until` already passed: the run checks for stuck uploads, then stops before scanning anything.
  await scanHeldUploads(at, { until: Date.now() });
  assert.equal((await stuckIncidents()).length, 0, "20 minutes is normal");

  await held(r, "old1", at - 70 * MIN);
  await held(r, "old2", at - 95 * MIN);
  await scanHeldUploads(at, { until: Date.now() });
  const once = await stuckIncidents();
  assert.equal(once.length, 1);
  assert.equal(once[0].message, "2 uploads have waited over an hour for the virus check");
  assert.match(once[0].detail, /^oldest held 95 min ago; no daily scan budget is spent today;/);
  const { q } = await import("../src/lib/db");
  assert.ok(await q.get("SELECT 1 FROM app_state WHERE key = 'once:held_uploads_stuck'"), "the claim is namespaced");
  assert.equal(await q.get("SELECT 1 FROM app_state WHERE key = 'held_uploads_stuck'"), undefined);

  await scanHeldUploads(at + 15 * MIN, { until: Date.now() });
  await scanHeldUploads(at + 30 * MIN, { until: Date.now() });
  assert.equal((await stuckIncidents()).length, 1, "one alert, not one per run");
});

test("when a daily scan budget is spent, the stuck alert says so", async () => {
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const { q } = await import("../src/lib/db");
  const at = Date.now();
  // The alert repeats every 6 hours at most: clear the first test's claim instead of waiting.
  await q.run("DELETE FROM app_state WHERE key = 'once:held_uploads_stuck'");
  await q.run("INSERT INTO scanner_budget (day, scope, spent_at) VALUES (?, 'sender:abc', ?)", new Date(at).toISOString().slice(0, 10), at);
  await scanHeldUploads(at, { until: Date.now() });
  const rows = await stuckIncidents();
  assert.equal(rows.length, 2);
  assert.match(rows[1].detail, /1 daily scan budget is spent today \(uploads from those senders wait for tomorrow\)/);
});

test("when the site-wide scan budget is spent, the stuck alert says every upload waits", async () => {
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const { q } = await import("../src/lib/db");
  const at = Date.now();
  await q.run("DELETE FROM app_state WHERE key = 'once:held_uploads_stuck'");
  await q.run("INSERT INTO scanner_budget (day, scope, spent_at) VALUES (?, 'all', ?)", new Date(at).toISOString().slice(0, 10), at);
  await scanHeldUploads(at, { until: Date.now() });
  const rows = await stuckIncidents();
  assert.equal(rows.length, 3);
  assert.match(rows[2].detail, /the site-wide daily scan budget is spent \(every upload waits for tomorrow\)/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// A fresh database migrates to the end with the four same-desk keys validated: the database vouches for every row.
process.env.DATA_DIR = testDataDir("ft-validate-same-desk-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

const KEYS = ["tracks_sender_same_desk", "tracks_collection_same_desk", "events_sender_same_desk", "held_replies_sender_same_desk"];

test("after migrating, the four same-desk keys are validated", async () => {
  const { q } = await import("../src/lib/db");
  const rows = await q.all<{ conname: string; convalidated: boolean }>(
    `SELECT conname, convalidated FROM pg_constraint WHERE conname IN (${KEYS.map(() => "?").join(", ")}) ORDER BY conname`,
    ...KEYS,
  );
  assert.deepEqual(rows.map((r) => r.conname), [...KEYS].sort(), "all four exist");
  for (const r of rows) assert.equal(r.convalidated, true, `${r.conname} is validated`);
});

test("a track whose sender is on another desk is refused", async () => {
  const { q } = await import("../src/lib/db");
  const t = Date.now();
  const desk = async (h: string) =>
    (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at) VALUES (?, 'h', ?, ?, 'pro', 'UTC', ?) RETURNING id", `${h}@vsd.io`, h, h, t))!.id;
  const a = await desk("vsda");
  const b = await desk("vsdb");
  const bSender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 's@vsd.io', 'S', ?) RETURNING id", b, t))!.id;
  await assert.rejects(
    q.run("INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at) VALUES (?, ?, 'tok-vsd', 'T', 'A', 't.wav', 'audio/wav', 1, ?)", a, bSender, t),
    /tracks_sender_same_desk/,
  );
});

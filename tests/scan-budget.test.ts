import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { testDataDir } from "./test-db";
import type { AddressInfo } from "node:net";

// A throwaway local database and storage folder for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-scan-budget-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
// Long enough for a scan under a full parallel run (400 ms failed once there: a1 was held as "scanner"). Nothing here
// waits for the deadline to pass: the fake scanner answers at once, and held or budget cases never call it.
process.env.SCAN_DEADLINE_MS = "10000";

/** A small valid 16-bit mono WAV. */
function wav() {
  const n = 8000;
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 10) * 3000), 44 + i * 2);
  return new Uint8Array(b);
}

/** A fake scanner Worker that is awake or asleep, answers every scan clean, and records every request. */
async function fakeScanner() {
  const state = { awake: true, seen: [] as string[] };
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      state.seen.push(`${req.method} ${req.url}`);
      const send = (status: number, body: unknown) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
      if (req.url === "/status") return send(200, { worker: true, container: state.awake ? "healthy" : "stopped" });
      state.awake = true;
      if (req.url === "/wake") return send(202, { waking: true });
      send(200, { clean: true });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  process.env.SCAN_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.SCAN_SECRET = "s".repeat(40);
  return { state, close: () => (server.close(), server.closeAllConnections()) };
}

test("one mailbox shares one scanner budget whatever its case or +tag, and the table never holds the email", async () => {
  const { senderScope } = await import("../src/lib/scan-budget");
  assert.equal(senderScope("Dj+one@Example.io", 1), senderScope("dj@example.io", 1));
  assert.notEqual(senderScope("dj@example.io", 1), senderScope("other@example.io", 1));
  assert.doesNotMatch(senderScope("dj@example.io", 1), /dj|example/);
  assert.equal(senderScope(undefined, 7), "desk:7");
});

test("scanner budget: a sender over their daily guard is held with an honest message, not scanned; others go through; the next day lets them through", async () => {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { completeUpload, UploadHeld, UPLOAD_HELD_BUDGET } = await import("../src/lib/intake");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const store = await storage();
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('r@x.io','h','Rae','rae','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", uid, t))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, uid);
  const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))!;
  const file = wav();
  const upload = async (id: string, email: string) => {
    const key = `audio/${uid}/${id}.wav`;
    await store.put(key, file, "audio/wav");
    const meta = { name: "S", email, title: id, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true };
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)", id, uid, key, ".wav", file.length, JSON.stringify(meta), "x", Date.now());
    // completeUpload ends with Next's after() (follow-up emails), which needs a real request; the track is saved before it.
    return completeUpload(receiver as never, id, { duration: 1, bpm: null, peaks: null }).catch((e: Error) => {
      if (!/outside a request scope/.test(e.message)) throw e;
    });
  };
  const heldFor = (p: Promise<unknown>, reason: string, message?: string) =>
    assert.rejects(p, (e: unknown) => e instanceof UploadHeld && e.reason === reason && (message === undefined || e.message === message));
  const tracks = async () => (await q.all<{ title: string }>("SELECT title FROM tracks ORDER BY id")).map((r) => r.title);
  const scans = (seen: string[]) => seen.filter((s) => s === "POST /scan").length;
  const incidents = (like: string) => q.all("SELECT 1 FROM incidents WHERE message LIKE ?", `%${like}%`);
  // The scanner going idle between sends, as far as the budget knows.
  const idle = () => q.run("UPDATE scanner_budget SET awake_until = 0 WHERE scope = 'all'");
  process.env.SCAN_BUDGET_SENDER_SCANS = "2";
  // The old platform caps are gone: these settings no longer hold anyone.
  process.env.SCAN_BUDGET_WAKES = "1";
  process.env.SCAN_BUDGET_MINUTES = "1";
  const fake = await fakeScanner();
  try {
    // 1. Two scans for one mailbox (case and +tag share it), each after the scanner went idle: both delivered.
    await upload("a1", "dj@sender.io");
    await idle();
    await upload("a2", "DJ+two@sender.io");
    assert.deepEqual(await tracks(), ["a1", "a2"]);

    // 2. The third is over this sender's guard: held, never scanned, told it is added later (no time promise); one incident a day.
    fake.state.seen = [];
    await heldFor(upload("a3", "dj+three@sender.io"), "budget", UPLOAD_HELD_BUDGET);
    assert.equal(scans(fake.state.seen), 0, "the scanner isn't called for it");
    assert.match(UPLOAD_HELD_BUDGET, /a lot of files today/);
    assert.doesNotMatch(UPLOAD_HELD_BUDGET, /tomorrow|minute|hour/, "no time promise (owner, 13 Dec)");
    assert.deepEqual(await tracks(), ["a1", "a2"], "nothing reaches the desk unscanned");
    await heldFor(upload("a4", "dj@sender.io"), "budget");
    assert.equal((await incidents("daily virus-check budget")).length, 1, "ops is told once per sender per day");
    assert.equal((await incidents("scanner's daily budget is spent")).length, 0, "no platform-wide hold");

    // 3. Other senders go through, past the old platform caps, after idle spells; a scanner hold says up to 20 minutes.
    await idle();
    await upload("c1", "third@sender.io");
    await idle();
    await upload("c2", "fourth@sender.io");
    fake.state.awake = false;
    await heldFor(upload("b1", "other@sender.io"), "scanner");
    fake.state.seen = [];
    assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 2 });
    assert.equal(scans(fake.state.seen), 1, "the batch scans only the other sender's file");
    assert.deepEqual(await tracks(), ["a1", "a2", "c1", "c2", "b1"]);

    // 4. The next day: the held files are scanned and delivered.
    await q.run("UPDATE scanner_budget SET day = '2000-01-01'");
    assert.deepEqual(await scanHeldUploads(), { delivered: 2, refused: 0, gaveUp: 0, waiting: 0 });
    assert.deepEqual((await tracks()).sort(), ["a1", "a2", "a3", "a4", "b1", "c1", "c2"]);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
    delete process.env.SCAN_BUDGET_SENDER_SCANS;
    delete process.env.SCAN_BUDGET_WAKES;
    delete process.env.SCAN_BUDGET_MINUTES;
  }
});

test("a busy day: 120 senders spread over the day keep the scanner up past the old 720-minute cap, none held; one sender stops at 100, a desk at 300; a refund hands back one scan", async () => {
  const { q } = await import("../src/lib/db");
  const { chargeScanner, refundScanner, senderScope } = await import("../src/lib/scan-budget");
  process.env.SCAN_URL = "http://127.0.0.1:9";
  try {
    const day = Date.UTC(2031, 0, 1);
    let at = day;
    for (let i = 0; i < 120; i++) {
      at += 11 * 60_000; // each after the scanner went idle: a fresh 10 minutes every time
      assert.equal((await chargeScanner(senderScope(`s${i}@busy.io`, 1), at)).ok, true);
    }
    const all = await q.get<{ wakes: number; awake_ms: number }>("SELECT wakes, awake_ms FROM scanner_budget WHERE day = '2031-01-01' AND scope = 'all'");
    assert.equal(Number(all!.wakes), 120);
    assert.ok(Number(all!.awake_ms) > 720 * 60_000, "more scanner minutes than the old platform cap, none held");

    const one = senderScope("heavy@busy.io", 1);
    for (let i = 0; i < 100; i++) assert.equal((await chargeScanner(one, day + i)).ok, true);
    assert.deepEqual(await chargeScanner(one, day + 200), { ok: false, scope: "sender" });
    const desk = senderScope(null, 42);
    for (let i = 0; i < 300; i++) assert.equal((await chargeScanner(desk, day + i)).ok, true);
    assert.deepEqual(await chargeScanner(desk, day + 400), { ok: false, scope: "sender" });

    const other = senderScope("refund@busy.io", 1);
    for (let i = 0; i < 99; i++) await chargeScanner(other, day + i);
    const last = await chargeScanner(other, day + 100);
    assert.equal(last.ok, true);
    assert.equal((await chargeScanner(other, day + 101)).ok, false, "100 used");
    await refundScanner(last);
    assert.equal((await chargeScanner(other, day + 102)).ok, true, "the scanner never answered: that scan is handed back");
  } finally {
    delete process.env.SCAN_URL;
  }
});

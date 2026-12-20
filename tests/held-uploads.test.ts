import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { testDataDir } from "./test-db";
import type { AddressInfo } from "node:net";

// A throwaway local database and storage folder for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-held-uploads-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
// A scanner that stays down is waited for this long (the real wait is 150 s).
process.env.SCAN_DEADLINE_MS = "400";

/** A small valid 16-bit mono WAV. */
function wav(seconds = 1) {
  const rate = 8000;
  const n = rate * seconds;
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 10) * 3000), 44 + i * 2);
  return new Uint8Array(b);
}

/** A fake scanner Worker: asleep or awake, and what each scan answers. Records every request. */
async function fakeScanner() {
  const state = {
    awake: false,
    answer: "clean" as "clean" | "infected" | "down",
    failKey: "",
    // How the scanner answers for failKey: it can't check the file (502 Scan failed), refuses the key (400 Bad key), or
    // answers a plain server error without a verdict (500).
    fail: "scanfailed" as "scanfailed" | "badkey" | "error500" | "accessdenied",
    // Runs inside the scan request, before the answer (a test can change the database mid-scan).
    onScan: null as null | (() => Promise<void>),
    seen: [] as string[],
    scanned: [] as string[],
    // Requests the fake is still handling. One the app gave up on (its time ran out) is still read here afterwards, with
    // whatever answer is set by then, so a test that changes the answer waits for this to reach 0 first (settled()).
    open: 0,
    // Sockets that sent a request and haven't had their answer or been closed: a request the app aborted can still sit
    // unread on one, so settled() waits for these too, not only for requests the fake has started handling.
    pending: new Set<import("node:net").Socket>(),
  };
  const server = http.createServer((req, res) => {
    state.open++;
    state.pending.add(req.socket);
    const done = () => state.pending.delete(req.socket);
    res.on("finish", done);
    req.socket.on("close", done);
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => void handle().finally(() => state.open--));
    const handle = async () => {
      state.seen.push(`${req.method} ${req.url}`);
      const send = (status: number, body: unknown) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
      if (req.url === "/status") return send(200, { worker: true, container: state.awake ? "healthy" : "stopped" });
      if (req.url === "/wake") {
        state.awake = state.answer !== "down";
        return send(202, { waking: true });
      }
      if (state.answer === "down") return send(503, { error: "Scanner starting" });
      // A request the app already gave up on (its time ran out and it aborted) can still be read here late, under load,
      // after a test changed the answer: the app never sees that answer, so it isn't a scan of the next run.
      if (req.socket.destroyed) return;
      state.scanned.push(String((JSON.parse(body || "{}") as { key?: string }).key ?? ""));
      if (state.onScan) await state.onScan();
      // The container couldn't read or check this one file.
      if (state.failKey && body.includes(state.failKey)) {
        if (state.fail === "badkey") return send(400, { error: "Bad key" });
        if (state.fail === "error500") return send(500, { error: "Internal" });
        // The scanner's own bucket keys are wrong or rotated: every file fails the same way.
        if (state.fail === "accessdenied") return send(502, { error: "Scan failed", reason: "AccessDenied" });
        return send(502, { error: "Scan failed", reason: "NoSuchKey" });
      }
      state.awake = true;
      send(200, state.answer === "infected" ? { clean: false, signature: "Eicar-Test-Signature" } : { clean: true });
    };
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  process.env.SCAN_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.SCAN_SECRET = "s".repeat(40);
  return {
    state,
    settled: async () => {
      // Requests in hand, then a short quiet spell for one still on its way in (aborted by the app, read late).
      for (let quiet = 0, i = 0; quiet < 5 && i < 400; i++) {
        await new Promise((r) => setTimeout(r, 10));
        quiet = state.open === 0 && state.pending.size === 0 ? quiet + 1 : 0;
      }
      assert.equal(state.open, 0, "the fake scanner still has requests open");
    },
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

test("hold and scan: an asleep scanner holds the upload without waking; the batch wakes it once, delivers, refuses, waits and gives up", async () => {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { completeUpload, HELD_TTL, UploadHeld } = await import("../src/lib/intake");
  const { heldUploadReasons, heldUploads, scanHeldUploads } = await import("../src/lib/held-uploads");
  const { RUN_JOB } = await import("../src/lib/cron-jobs");
  const { lastRuns } = await import("../src/lib/cron");
  const store = await storage();
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('r@x.io','h','Rae','rae','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", uid, t))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, uid);
  const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))!;
  const file = wav();
  const upload = async (id: string, title: string) => {
    const key = `audio/${uid}/${id}.wav`;
    await store.put(key, file, "audio/wav");
    const meta = { name: "S", email: `${id}@sender.io`, title, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true };
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)", id, uid, key, ".wav", file.length, JSON.stringify(meta), "x", Date.now());
  };
  const hold = (id: string) => assert.rejects(completeUpload(receiver as never, id, { duration: 61, bpm: 124, peaks: null }), (e: unknown) => e instanceof UploadHeld);
  const tracks = () => q.all<{ title: string; duration: number | null }>("SELECT title, duration FROM tracks ORDER BY id");
  const keyOf = async (id: string) => (await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", id))!.file_key;
  const mailTo = (to: string) => q.get<{ subject: string }>("SELECT subject FROM outbox WHERE to_email = ? ORDER BY id DESC LIMIT 1", to);
  const fake = await fakeScanner();
  // Steps 1-3 need the scanner's answer within the deadline: 400 ms ran out once under a full parallel run (2 Nov, the
  // batch delivered 0 of 2). Steps 4-5 wait it out on purpose (the scanner never answers), so they go back to 400 ms.
  process.env.SCAN_DEADLINE_MS = "10000";
  try {
    // 1. Asleep: both sends are held at once; nothing scanned and nothing woken for single files; no tracks.
    await upload("a1", "First");
    await upload("a2", "Second");
    await hold("a1");
    await hold("a2");
    assert.deepEqual(fake.state.seen, ["GET /status", "GET /status"], "asked whether it's awake, never woke it or scanned");
    assert.equal((await tracks()).length, 0, "nothing reaches the desk unscanned");
    assert.equal((await heldUploads()).count, 2);
    assert.deepEqual((await heldUploadReasons()).reasons.map(({ reason, count }) => ({ reason, count })), [{ reason: "scanner", count: 2 }]);

    // 2. The batch: one wake-up, both scanned clean, both delivered with the analysis kept from the request.
    fake.state.seen = [];
    const run = await RUN_JOB.scan(Date.now());
    assert.equal(run.ok, true);
    const saved = await q.all<{ id: number }>("SELECT id FROM tracks ORDER BY id");
    const deliveries = saved.map(({ id }) => ({ kind: "track", id, deskId: uid }));
    assert.equal(deliveries.length, 2);
    assert.deepEqual(run.result, { delivered: 2, refused: 0, gaveUp: 0, waiting: 0, deliveries });
    assert.deepEqual((await lastRuns()).scan?.result, run.result);
    const history = await q.get<{ result: string }>("SELECT result FROM job_runs WHERE job = 'scan' ORDER BY id DESC LIMIT 1");
    assert.deepEqual(JSON.parse(history!.result), run.result);
    assert.equal(fake.state.seen.filter((s) => s === "POST /wake").length, 1, "one wake-up for the whole batch");
    assert.deepEqual((await tracks()).map((r) => [r.title, Number(r.duration)]), [["First", 61], ["Second", 61]]);
    assert.equal((await heldUploads()).count, 0);
    fake.state.seen = [];
    assert.equal((await scanHeldUploads()).delivered, 0);
    assert.deepEqual(fake.state.seen, [], "an empty queue doesn't wake the scanner");

    // 3. Flagged in the batch: discarded, no track, the sender is emailed.
    fake.state.awake = false;
    await upload("b1", "Bad");
    await hold("b1");
    const sealedB1 = await keyOf("b1");
    assert.ok(await store.head(sealedB1), "the held file is kept, sealed");
    fake.state.answer = "infected";
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 1, gaveUp: 0, waiting: 0 });
    assert.equal(await store.head(sealedB1), null, "the flagged file is gone");
    assert.equal((await tracks()).length, 2);
    assert.match((await mailTo("b1@sender.io"))?.subject ?? "", /wasn't sent: Bad/);

    // 4. Scanner still down after waiting: they stay held for the next run (not the file's fault: no try counted).
    process.env.SCAN_DEADLINE_MS = "400";
    fake.state.answer = "down";
    fake.state.awake = false;
    await upload("c1", "Waiting One");
    await upload("c2", "Waiting Two");
    await hold("c1");
    await hold("c2");
    const sealedC1First = await keyOf("c1");
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 2 });
    assert.equal(await keyOf("c1"), sealedC1First, "a held file is sealed once, not copied again on every try");
    assert.equal((await q.get<{ held_tries: number }>("SELECT held_tries FROM uploads WHERE id = 'c1'"))?.held_tries, 0);
    assert.equal((await tracks()).length, 2, "still nothing unscanned on the desk");

    // 5. Held over a day because the scanner is down (owner, 8 Dec): never expired, never deleted, the sender isn't told
    // it failed; it's rescanned every run and delivered once the scanner is back.
    assert.equal((await q.get<{ held_reason: string }>("SELECT held_reason FROM uploads WHERE id = 'c1'"))?.held_reason, "scanner");
    await q.run("UPDATE uploads SET held_at = ?, claimed_at = NULL WHERE id = 'c1'", Date.now() - 3 * HELD_TTL);
    const sealedC1 = await keyOf("c1");
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 2 });
    assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 'c1' AND held_at IS NOT NULL"), "still held after three days");
    assert.ok(await store.head(sealedC1), "its sealed file is kept");
    assert.equal(await mailTo("c1@sender.io"), undefined, "the sender isn't told it wasn't sent");
    assert.equal((await tracks()).length, 2, "still nothing unscanned on the desk");
    process.env.SCAN_DEADLINE_MS = "10000";
    fake.state.answer = "clean";
    await q.run("UPDATE uploads SET claimed_at = NULL");
    assert.deepEqual(await scanHeldUploads(), { delivered: 2, refused: 0, gaveUp: 0, waiting: 0 });
    assert.deepEqual((await tracks()).map((r) => r.title).slice(2).sort(), ["Waiting One", "Waiting Two"]);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
    process.env.SCAN_DEADLINE_MS = "400";
  }
});

test("hold and scan: a database failure in the batch is never counted as delivered, and the time budget leaves the rest held", async () => {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { completeUpload, UploadHeld } = await import("../src/lib/intake");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const { failOnce } = await import("./fail-once");
  const store = await storage();
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('d@x.io','h','Dee','dee','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", uid, t))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, uid);
  const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))!;
  const file = wav();
  const held = async (id: string) => {
    const key = `audio/${uid}/${id}.wav`;
    await store.put(key, file, "audio/wav");
    const meta = { name: "S", email: `${id}@sender.io`, title: id, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true };
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)", id, uid, key, ".wav", file.length, JSON.stringify(meta), "x", Date.now());
    await assert.rejects(completeUpload(receiver as never, id, { duration: 61, bpm: 124, peaks: null }), (e: unknown) => e instanceof UploadHeld);
  };
  const tracks = () => q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?", uid);
  const incidents = () => q.count("SELECT COUNT(*) AS n FROM incidents WHERE kind = 'upload_failed'");
  // Only this test's uploads: anything still held from the test above would be scanned first.
  await q.run("DELETE FROM uploads");
  const fake = await fakeScanner();
  try {
    // 1. The connection drops while the track is saved: not delivered, still held with its file, and an incident.
    await held("d1");
    const before = await incidents();
    let restore = failOnce(q as never, /INSERT INTO tracks/);
    let out;
    try {
      out = await scanHeldUploads();
    } finally {
      restore();
    }
    assert.equal(out.delivered, 0, "nothing was delivered");
    assert.equal(await tracks(), 0);
    const row = await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = 'd1' AND held_at IS NOT NULL");
    assert.ok(row && (await store.head(row.file_key)), "still held, file kept, for the next run");
    assert.equal(await incidents(), before + 1);

    // 2. The upload's record was removed meanwhile and no track was made: an incident, and no email. Only an erase or
    // a deleted account removes it, so its sender isn't written to.
    await q.run("UPDATE uploads SET claimed_at = NULL WHERE id = 'd1'");
    restore = failOnce(q as never, /INSERT INTO tracks/);
    const { run } = q;
    q.run = async (sql: string, ...args: unknown[]) =>
      /SET claimed_at = NULL WHERE id/.test(sql) ? run.call(q, "DELETE FROM uploads WHERE id = ?", ...args.slice(-1)) : run.call(q, sql, ...args);
    try {
      out = await scanHeldUploads();
    } finally {
      q.run = run;
      restore();
    }
    assert.equal(out.delivered, 0, "a vanished upload with no track is not 'delivered'");
    assert.equal(out.refused, 1);
    assert.equal(await incidents(), before + 2);
    assert.equal(await mailsTo("d1"), 0);

    // 3. Not enough time left in the run: nothing is started, the scanner isn't woken, both wait for the next run.
    fake.state.awake = false;
    await held("e1");
    await held("e2");
    fake.state.seen = [];
    out = await scanHeldUploads(undefined, { until: Date.now() + 10_000 });
    assert.deepEqual(out, { delivered: 0, refused: 0, gaveUp: 0, waiting: 2 });
    assert.equal(fake.state.seen.filter((s) => s === "POST /wake").length, 0, "not woken for a run that can't finish");
    assert.equal(await tracks(), 0);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("hold and scan for stems: a stem sent while the scanner sleeps is held, then attached by the batch; a flagged one is refused and its sender emailed", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { UploadHeld } = await import("../src/lib/intake");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const S = await import("../src/lib/stems");
  const store = await storage();
  await q.run("DELETE FROM uploads"); // what the first test left held
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('st@x.io','h','Sol','sol','pro','UTC',?,?) RETURNING id", t, t))!.id;
  await q.run("INSERT INTO feature_switches (feature, plans, users, updated_at) VALUES ('stems', '[]', ?, ?) ON CONFLICT (feature) DO UPDATE SET users = excluded.users", JSON.stringify([uid]), t);
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 'stemsender@x.io', 'S', ?) RETURNING id", uid, t))!.id;
  await q.run(
    "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at, stems_requested_at) VALUES (?,?,'T','A','stem-track','audio/x.wav','x.wav','audio/wav',1,?,?)",
    uid, sender, t, t,
  );
  // Since migration 0126 every track has its hash: rows made here get it as the migration gave old ones.
  await q.run("UPDATE tracks SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') WHERE token_hash IS NULL AND token IS NOT NULL");
  const trackId = (await q.get<{ id: number }>("SELECT id FROM tracks WHERE token = 'stem-track'"))!.id;
  // A sealed copy, as every track has once it's made (the batch rebuilds the receipt token from it).
  const { sealReceiptToken } = await import("../src/lib/receipt-token");
  await q.run("UPDATE tracks SET token_sealed = ?, token = NULL WHERE id = ?", sealReceiptToken("stem-track", trackId), trackId);
  const file = wav();
  const send = async (name: string) => {
    const { uploadId } = await S.startStemUpload("stem-track", name, file.length, "2.2.2.2");
    const key = (await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", uploadId))!.file_key;
    await store.put(key, file, "audio/wav");
    return S.completeStemUpload("stem-track", uploadId);
  };
  const fake = await fakeScanner();
  try {
    // Asleep: held, nothing attached, and neither starting nor finishing the upload woke the scanner.
    await assert.rejects(send("drums.wav"), (e: unknown) => e instanceof UploadHeld);
    assert.deepEqual(fake.state.seen, ["GET /status"]);
    assert.equal((await S.stemsFor(trackId)).length, 0, "nothing unscanned on the track");

    // The batch wakes it and attaches the stem; the receipt lists it.
    assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 0 });
    assert.deepEqual((await S.stemsFor(trackId)).map((s) => s.name), ["drums.wav"]);
    assert.deepEqual(S.stemsSent((await q.get<{ stems_sent: string | null }>("SELECT stems_sent FROM tracks WHERE id = ?", trackId))!), ["drums.wav"]);

    // Flagged in the batch: not attached, and the sender (found through the track) is emailed.
    fake.state.awake = false;
    await assert.rejects(send("bad.wav"), (e: unknown) => e instanceof UploadHeld);
    fake.state.answer = "infected";
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 1, gaveUp: 0, waiting: 0 });
    assert.equal((await S.stemsFor(trackId)).length, 1);
    const mail = await q.get<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE to_email = 'stemsender@x.io' ORDER BY id DESC LIMIT 1");
    assert.match(mail?.subject ?? "", /Your stem wasn't sent: bad\.wav/);

    // The save fails and so does looking for the stem: it waits, and the next run attaches it.
    fake.state.answer = "clean";
    fake.state.awake = false;
    await assert.rejects(send("bass.wav"), (e: unknown) => e instanceof UploadHeld);
    const { get } = q;
    let looked = false;
    q.get = (async (...args: unknown[]) => {
      const sql = String(args[0]).trim();
      looked ||= /^SELECT id FROM stems WHERE track_id/.test(sql);
      if (/^UPDATE uploads SET claimed_at|^SELECT id FROM stems WHERE track_id/.test(sql)) throw new Error("Connection terminated unexpectedly");
      return (get as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    try {
      assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 1 });
    } finally {
      q.get = get;
    }
    assert.ok(looked, "the look-up was reached");
    assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 0 });
    assert.equal((await S.stemsFor(trackId)).length, 2);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("hold and scan: a file the running scanner can't check doesn't hold up the rest, and is given up on after 3 tries", async () => {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { completeUpload, UploadHeld } = await import("../src/lib/intake");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const store = await storage();
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('f@x.io','h','Fay','fay','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", uid, t))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, uid);
  const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))!;
  const file = wav();
  const held = async (id: string) => {
    const key = `audio/${uid}/${id}.wav`;
    await store.put(key, file, "audio/wav");
    const meta = { name: "S", email: `${id}@sender.io`, title: id, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true };
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)", id, uid, key, ".wav", file.length, JSON.stringify(meta), "x", Date.now());
    await assert.rejects(completeUpload(receiver as never, id, { duration: 61, bpm: 124, peaks: null }), (e: unknown) => e instanceof UploadHeld);
  };
  const tries = async (id: string) => (await q.get<{ held_tries: number }>("SELECT held_tries FROM uploads WHERE id = ?", id))?.held_tries;
  const titles = async () => (await q.all<{ title: string }>("SELECT title FROM tracks WHERE user_id = ?", uid)).map((r) => r.title);
  await q.run("UPDATE uploads SET held_at = NULL");
  const fake = await fakeScanner();
  try {
    await held("f1");
    await held("f2");
    fake.state.failKey = (await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = 'f1'"))!.file_key;
    // 1. f1 can't be checked (one try counted); f2 behind it is still delivered in the same run.
    assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 1 });
    assert.deepEqual(await titles(), ["f2"]);
    assert.equal(await tries("f1"), 1);
    assert.equal((await q.get<{ held_reason: string }>("SELECT held_reason FROM uploads WHERE id = 'f1'"))?.held_reason, "file");
    // 2. Next runs: a second try, then the third gives up on it: file deleted, sender told, never on the desk.
    await q.run("UPDATE uploads SET claimed_at = NULL");
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 1 });
    assert.equal(await tries("f1"), 2);
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 1, gaveUp: 0, waiting: 0 });
    assert.equal(await q.get("SELECT 1 FROM uploads WHERE id = 'f1'"), undefined);
    assert.equal(await store.head(fake.state.failKey), null, "its file is deleted");
    assert.deepEqual(await titles(), ["f2"]);
    assert.match((await q.get<{ subject: string }>("SELECT subject FROM outbox WHERE to_email = 'f1@sender.io' ORDER BY id DESC LIMIT 1"))?.subject ?? "", /wasn't sent: f1/);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("hold expiry: a budget hold still runs out after a day; a scanner hold and an older hold without a reason don't", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { HELD_TTL } = await import("../src/lib/intake");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const store = await storage();
  await q.run("DELETE FROM uploads");
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('g@x.io','h','Gus','gus','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const old = t - HELD_TTL - 60_000;
  const held = async (id: string, reason: string | null, createdAt = old, heldAt = old) => {
    const key = `audio/${uid}/${id}.wav`;
    await store.put(key, wav(), "audio/wav");
    const meta = { name: "S", email: `${id}@sender.io`, title: id, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true };
    await q.run(
      "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at, held_reason) VALUES (?,?,?,?,?,?,?,?,?,?)",
      id, uid, key, ".wav", 4, JSON.stringify(meta), "x", createdAt, heldAt, reason,
    );
    return key;
  };
  const budgetKey = await held("g1", "budget");
  await held("g2", "scanner");
  await held("g3", null);
  // The hard 30 days counts for every reason: a budget or file hold on an upload 40 days old runs out even if it was
  // held only an hour ago. One held an hour ago on a younger upload keeps its own 24-hour clock.
  await held("g4", "budget", t - 40 * 24 * 3_600_000, t - 3_600_000);
  await held("g5", "file", t - 40 * 24 * 3_600_000, t - 3_600_000);
  await held("g6", "budget", t - 2 * 24 * 3_600_000, t - 3_600_000);
  // An expired hold a completion is working on right now is left to it.
  await held("g7", "budget");
  await q.run("UPDATE uploads SET claimed_at = ? WHERE id = 'g7'", t);
  // `until` already passed: only the expiry pass runs, nothing is scanned.
  const out = await scanHeldUploads(t, { until: Date.now() });
  assert.equal(out.gaveUp, 3);
  assert.equal(await q.get("SELECT 1 FROM uploads WHERE id = 'g1'"), undefined, "the budget hold ran out as before");
  assert.equal(await store.head(budgetKey), null, "its file is deleted");
  assert.match((await q.get<{ subject: string }>("SELECT subject FROM outbox WHERE to_email = 'g1@sender.io' ORDER BY id DESC LIMIT 1"))?.subject ?? "", /wasn't sent: g1/);
  assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 'g2'"), "a scanner hold never runs out");
  assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 'g3'"), "a hold from before held_reason counts as a scanner hold");
  assert.equal(await q.get("SELECT 1 FROM uploads WHERE id = 'g4'"), undefined, "a budget hold on an upload over 30 days old runs out");
  assert.equal(await q.get("SELECT 1 FROM uploads WHERE id = 'g5'"), undefined, "a file hold on an upload over 30 days old runs out");
  assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 'g6'"), "a budget hold an hour old on a younger upload is kept");
  assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 'g7'"), "a live claim is never expired under its completion");
});

test("hold expiry: the 30-day backstop refuses a scanner hold whose upload started 31 days ago and keeps one at 29", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { HELD_SCANNER_MAX } = await import("../src/lib/intake");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const store = await storage();
  await q.run("DELETE FROM uploads");
  const t = Date.now();
  const DAY = 24 * 3_600_000;
  assert.equal(HELD_SCANNER_MAX, 30 * DAY);
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('k@x.io','h','Kai','kai','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const held = async (id: string, createdAt: number, heldAt = createdAt) => {
    const key = `audio/${uid}/${id}.wav`;
    await store.put(key, wav(), "audio/wav");
    const meta = { name: "S", email: `${id}@sender.io`, title: id, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true };
    await q.run(
      "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at, held_reason) VALUES (?,?,?,?,?,?,?,?,?,'scanner')",
      id, uid, key, ".wav", 4, JSON.stringify(meta), "x", createdAt, heldAt,
    );
    return key;
  };
  await held("k29", t - 29 * DAY);
  const oldKey = await held("k31", t - 31 * DAY);
  // Saved before titles were cleaned: its line break stays out of the email's subject.
  await held("k32", t - 32 * DAY);
  await q.run("UPDATE uploads SET meta = replace(meta, '\"title\":\"k32\"', ?) WHERE id = 'k32'", '"title":"Night\\nBcc: x"');
  const out = await scanHeldUploads(t, { until: Date.now() });
  assert.equal(out.gaveUp, 2);
  const broken = await q.get<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE to_email = 'k32@sender.io' ORDER BY id DESC LIMIT 1");
  assert.match(broken?.subject ?? "", /wasn't sent: Night Bcc: x/);
  assert.ok(!/Night[\r\n]/.test(broken?.body ?? ""));
  assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 'k29'"), "29 days: still held");
  assert.equal(await q.get("SELECT 1 FROM uploads WHERE id = 'k31'"), undefined, "31 days: refused");
  assert.equal(await store.head(oldKey), null, "its stored file is deleted");
  assert.match((await q.get<{ subject: string }>("SELECT subject FROM outbox WHERE to_email = 'k31@sender.io' ORDER BY id DESC LIMIT 1"))?.subject ?? "", /wasn't sent: k31/);
});

test("holdUpload: a hold from before held_reason counts as a scanner hold, so leaving it for a budget or file hold starts a fresh day", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { holdUpload } = await import("../src/lib/intake");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const store = await storage();
  await q.run("DELETE FROM uploads");
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('l@x.io','h','Lee','lee','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const threeDays = t - 3 * 24 * 3_600_000;
  for (const id of ["legacy-budget", "legacy-file"]) {
    const key = `audio/${uid}/${id}.wav`;
    await store.put(key, wav(), "audio/wav");
    const meta = { name: "S", email: `${id}@sender.io`, title: id, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true };
    // Held three days ago by code without held_reason: the column is null.
    await q.run(
      "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at) VALUES (?,?,?,?,?,?,?,?,?)",
      id, uid, key, ".wav", 4, JSON.stringify(meta), "x", threeDays, threeDays,
    );
  }
  await holdUpload("legacy-budget", "budget");
  await holdUpload("legacy-file", "file");
  const rows = await q.all<{ id: string; held_at: number; held_reason: string }>("SELECT id, held_at, held_reason FROM uploads ORDER BY id");
  for (const r of rows) assert.ok(Number(r.held_at) >= t, `${r.id}: a fresh 24 hours, not three days old`);
  assert.deepEqual(rows.map((r) => r.held_reason), ["budget", "file"]);
  // `until` already passed: only the expiry pass runs. Neither is expired.
  assert.equal((await scanHeldUploads(Date.now(), { until: Date.now() })).gaveUp, 0);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads"), 2);
});

test("hold expiry: bouncing between scanner and budget holds can't push past 30 days from the upload's start", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { holdUpload } = await import("../src/lib/intake");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const store = await storage();
  await q.run("DELETE FROM uploads");
  const DAY = 24 * 3_600_000;
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('b@x.io','h','Bo','bo','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const key = `audio/${uid}/bounce.wav`;
  await store.put(key, wav(), "audio/wav");
  const meta = { name: "S", email: "bounce@sender.io", title: "Bounce", artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true };
  const started = t - 29 * DAY;
  await q.run(
    "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at, held_reason) VALUES ('bounce',?,?,?,?,?,?,?,?,'scanner')",
    uid, key, ".wav", 4, JSON.stringify(meta), "x", started, started,
  );
  // Over the days: the outage spends the budget (scanner to budget resets held_at), the budget refills and the scanner
  // is still down (back to a scanner hold, keeping the reset time). held_at keeps moving forward.
  for (let i = 0; i < 4; i++) {
    await holdUpload("bounce", "budget");
    await holdUpload("bounce", "scanner");
  }
  const row = (await q.get<{ held_at: number; held_reason: string }>("SELECT held_at, held_reason FROM uploads WHERE id = 'bounce'"))!;
  assert.equal(row.held_reason, "scanner");
  assert.ok(Number(row.held_at) >= t, "the bounces moved held_at up to now");
  // Day 29 of the upload: still held. Day 31: refused, file deleted, sender emailed, whatever held_at says.
  assert.equal((await scanHeldUploads(t, { until: Date.now() })).gaveUp, 0);
  assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 'bounce'"));
  const later = t + 2 * DAY;
  assert.equal((await scanHeldUploads(later, { until: Date.now() })).gaveUp, 1);
  assert.equal(await q.get("SELECT 1 FROM uploads WHERE id = 'bounce'"), undefined, "refused 31 days after the upload started");
  assert.equal(await store.head(key), null, "its stored file is deleted");
  assert.match((await q.get<{ subject: string }>("SELECT subject FROM outbox WHERE to_email = 'bounce@sender.io' ORDER BY id DESC LIMIT 1"))?.subject ?? "", /wasn't sent: Bounce/);
});

test("holdUpload: leaving a scanner hold for a budget hold starts the day again; a scanner hold keeps its first time", async () => {
  const { q } = await import("../src/lib/db");
  const { holdUpload } = await import("../src/lib/intake");
  await q.run("DELETE FROM uploads");
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('h@x.io','h','Hal','hal','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const first = t - 5 * 24 * 3_600_000;
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at, held_reason) VALUES ('h1', ?, 'k', '.wav', 4, '{}', 'x', ?, ?, 'scanner')", uid, first, first);
  const row = () => q.get<{ held_at: number; held_reason: string; held_tries: number }>("SELECT held_at, held_reason, held_tries FROM uploads WHERE id = 'h1'");
  await holdUpload("h1", "scanner");
  assert.equal(Number((await row())!.held_at), first, "still down: the first hold time is kept");
  await holdUpload("h1", "budget");
  const r = (await row())!;
  assert.equal(r.held_reason, "budget");
  assert.ok(Number(r.held_at) >= t, "the budget's day starts now, not five days ago");
  assert.equal(r.held_tries, 0, "only a file the scanner failed on counts a try");
  await holdUpload("h1", "budget");
  assert.equal(Number((await row())!.held_at), Number(r.held_at), "a budget hold keeps its own start");
});

test("a long scanner outage never spends a scan budget: unanswered wake-ups and scans are refunded", async () => {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { completeUpload, UploadHeld } = await import("../src/lib/intake");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const store = await storage();
  await q.run("DELETE FROM uploads");
  await q.run("DELETE FROM scanner_budget");
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('o@x.io','h','Oz','oz','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", uid, t))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, uid);
  const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))!;
  const file = wav();
  const fake = await fakeScanner();
  process.env.SCAN_DEADLINE_MS = "400";
  try {
    fake.state.answer = "down";
    // Two senders' uploads, held while the scanner is down (the request itself is charged, then refunded).
    for (const id of ["o1", "o2"]) {
      const key = `audio/${uid}/${id}.wav`;
      await store.put(key, file, "audio/wav");
      const meta = { name: "S", email: `${id}@sender.io`, title: id, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true };
      await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)", id, uid, key, ".wav", file.length, JSON.stringify(meta), "x", Date.now());
      fake.state.awake = true; // looks awake, so the request tries to scan (and is charged) rather than holding at once
      await assert.rejects(completeUpload(receiver as never, id, { duration: 61, bpm: 124, peaks: null }), (e: unknown) => e instanceof UploadHeld);
    }
    // More batch runs than one sender's daily budget covers (12 wake-ups / 60 minutes): every one wakes and waits.
    for (let i = 0; i < 14; i++) {
      await q.run("UPDATE uploads SET claimed_at = NULL");
      const out = await scanHeldUploads();
      assert.equal(out.delivered + out.refused + out.gaveUp, 0);
    }
    const spent = await q.get<{ wakes: number; ms: number; spentAt: number }>(
      "SELECT COALESCE(SUM(wakes), 0)::int AS wakes, COALESCE(SUM(awake_ms), 0)::bigint AS ms, COUNT(spent_at)::int AS \"spentAt\" FROM scanner_budget",
    );
    assert.equal(Number(spent?.wakes), 0, "no wake-up charged, site-wide or to any sender");
    assert.equal(Number(spent?.ms), 0, "no scanner minutes charged");
    assert.equal(Number(spent?.spentAt), 0, "no budget marked spent");
    const reasons = await q.all<{ held_reason: string }>("SELECT held_reason FROM uploads ORDER BY id");
    assert.deepEqual(reasons.map((r) => r.held_reason), ["scanner", "scanner"], "still scanner holds, never budget holds");
    // The scanner comes back: both are scanned and delivered, and those answered calls are charged.
    process.env.SCAN_DEADLINE_MS = "10000";
    fake.state.answer = "clean";
    await q.run("UPDATE uploads SET claimed_at = NULL");
    assert.deepEqual(await scanHeldUploads(), { delivered: 2, refused: 0, gaveUp: 0, waiting: 0 });
    assert.ok(Number((await q.get<{ ms: number }>("SELECT COALESCE(SUM(awake_ms), 0)::bigint AS ms FROM scanner_budget"))?.ms) > 0, "answered scans are charged");
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
    process.env.SCAN_DEADLINE_MS = "400";
  }
});

/** A receiver with an open desk and a helper that stores a file and holds it through its own request (scanner asleep). */
async function heldDesk(handle: string) {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { completeUpload, UploadHeld } = await import("../src/lib/intake");
  const store = await storage();
  await q.run("DELETE FROM uploads");
  await q.run("DELETE FROM scanner_budget");
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?, 'h', 'R', ?, 'pro', 'UTC', ?, ?) RETURNING id", `${handle}@x.io`, handle, t, t))!.id;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", uid, t))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, uid);
  const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))!;
  const hold = async (id: string, bytes: Uint8Array = wav()) => {
    const key = `audio/${uid}/${id}.wav`;
    await store.put(key, bytes, "audio/wav");
    const meta = { name: "S", email: `${id}@sender.io`, title: id, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true };
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)", id, uid, key, ".wav", bytes.length, JSON.stringify(meta), "x", Date.now());
    await assert.rejects(completeUpload(receiver as never, id, { duration: 61, bpm: 124, peaks: null }), (e: unknown) => e instanceof UploadHeld);
    return (await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", id))!.file_key;
  };
  const titles = async () => (await q.all<{ title: string }>("SELECT title FROM tracks WHERE user_id = ? ORDER BY id", uid)).map((r) => r.title);
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  return { q, uid, hold, titles, store, scanHeldUploads };
}

test("hold and scan: a file the scanner answers without a verdict never blocks the next one; it's backed off and never refused for it", async () => {
  const fake = await fakeScanner();
  try {
    const { q, hold, titles, scanHeldUploads } = await heldDesk("nv");
    const k1 = await hold("n1");
    await hold("n2");
    fake.state.failKey = k1;
    fake.state.fail = "error500";
    // 1. n1 answers 500 (no verdict); n2 behind it is still scanned and delivered in the same run.
    assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 1 });
    assert.deepEqual(await titles(), ["n2"]);
    const row = () => q.get<{ held_reason: string; held_tries: number; held_misses: number; held_last_try: number | null }>("SELECT held_reason, held_tries, held_misses, held_last_try FROM uploads WHERE id = 'n1'");
    let r = (await row())!;
    assert.equal(r.held_reason, "scanner", "a scanner hold, never counted against the file");
    assert.equal(r.held_tries, 0);
    assert.equal(r.held_misses, 1);
    assert.ok(r.held_last_try, "the try is recorded");
    // 2. Backed off: the next run, straight after, leaves it alone (the scanner isn't asked about it again).
    const asked = fake.state.scanned.length;
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 0 });
    assert.equal(fake.state.scanned.length, asked);
    // 3. Well past the backoff, it's tried again, many more times than a file hold's limit, and never refused for it.
    for (let i = 0; i < HELD_MAX_TRIES_FOR_TEST + 3; i++) {
      await q.run("UPDATE uploads SET held_last_try = ?, claimed_at = NULL WHERE id = 'n1'", Date.now() - 7 * 3_600_000);
      assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 1 });
    }
    r = (await row())!;
    assert.equal(r.held_reason, "scanner");
    assert.equal(r.held_misses, HELD_MAX_TRIES_FOR_TEST + 4);
    // More than five answers without a verdict: the admins are told once, by receiver id only.
    const alerts = await q.all<{ detail: string }>("SELECT detail FROM incidents WHERE message LIKE '%answered without a verdict%'");
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].detail, /^receiver #\d+$/);
    // Nothing answered for n1 is charged: every no-verdict scan is handed back.
    // 4. The scanner is fixed: it's delivered on its next try.
    fake.state.failKey = "";
    await q.run("UPDATE uploads SET held_last_try = ? WHERE id = 'n1'", Date.now() - 7 * 3_600_000);
    assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 0 });
    assert.deepEqual(await titles(), ["n2", "n1"]);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});
const HELD_MAX_TRIES_FOR_TEST = 3;

test("hold and scan: a down scanner costs one wait per run, and the longest-untried upload goes first", async () => {
  const fake = await fakeScanner();
  try {
    const { q, hold, titles, scanHeldUploads } = await heldDesk("dn");
    await hold("d1");
    await hold("d2");
    // d1 was tried a minute ago; d2 never: d2 goes first.
    await q.run("UPDATE uploads SET held_last_try = ? WHERE id = 'd1'", Date.now() - 60_000);
    fake.state.answer = "down";
    const before = fake.state.seen.filter((s) => s === "POST /scan").length;
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 2 });
    const scans = fake.state.seen.filter((s) => s === "POST /scan").length - before;
    assert.ok(scans >= 1, "the first file waited for the scanner");
    // Only one file waited: the second was never sent to a scanner that never answered.
    const lastTry = await q.all<{ id: string; held_last_try: number | null }>("SELECT id, held_last_try FROM uploads ORDER BY id");
    assert.equal(lastTry.find((r) => r.id === "d1")!.held_last_try != null, true);
    assert.ok(Number(lastTry.find((r) => r.id === "d2")!.held_last_try) > 0, "d2 was tried first, and its try recorded");
    assert.ok(Number(lastTry.find((r) => r.id === "d1")!.held_last_try) < Number(lastTry.find((r) => r.id === "d2")!.held_last_try), "d1 wasn't tried this run");
    // Back up: the order follows the last try (d1, tried longest ago, first). A scan the down run gave up on is let
    // finish first, while the fake still answers "down", so it isn't counted as a scan of this run.
    await fake.settled();
    fake.state.answer = "clean";
    fake.state.scanned = [];
    await q.run("UPDATE uploads SET claimed_at = NULL");
    process.env.SCAN_DEADLINE_MS = "10000";
    assert.deepEqual(await scanHeldUploads(), { delivered: 2, refused: 0, gaveUp: 0, waiting: 0 });
    // The order they reached the desk, not the order requests reached the fake: a scan the down run gave up on can
    // still arrive at the fake late, after settled() saw nothing open.
    assert.deepEqual(await titles(), ["d1", "d2"]);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
    process.env.SCAN_DEADLINE_MS = "400";
  }
});

test("hold and scan: a key the scanner refuses (400 Bad key) is a scanner hold, backed off and never refused for it", async () => {
  const fake = await fakeScanner();
  try {
    const { q, hold, titles, store, scanHeldUploads } = await heldDesk("bk");
    const { HELD_MAX_TRIES } = await import("../src/lib/intake");
    const k1 = await hold("b1");
    fake.state.failKey = k1;
    fake.state.fail = "badkey";
    const row = () => q.get<{ held_reason: string; held_tries: number; held_misses: number }>("SELECT held_reason, held_tries, held_misses FROM uploads WHERE id = 'b1'");
    // More runs than a file hold's limit: the scanner's folder list is behind the app, not the file.
    for (let i = 1; i <= HELD_MAX_TRIES + 1; i++) {
      await q.run("UPDATE uploads SET claimed_at = NULL, held_last_try = ?", Date.now() - 7 * 3_600_000);
      assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 1 });
      assert.deepEqual({ ...(await row())! }, { held_reason: "scanner", held_tries: 0, held_misses: i }, `run ${i}`);
    }
    // Backed off: straight after, it isn't asked about again.
    const asked = fake.state.scanned.length;
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 0 });
    assert.equal(fake.state.scanned.length, asked);
    assert.equal(Number((await q.get<{ n: number }>("SELECT COALESCE(SUM(wakes), 0)::int AS n FROM scanner_budget WHERE scope = 'all'"))?.n), 0, "every run refunded");
    assert.ok(await store.head(k1), "the file is kept");
    // The scanner is redeployed with the folder: delivered.
    fake.state.failKey = "";
    await q.run("UPDATE uploads SET held_last_try = ?", Date.now() - 7 * 3_600_000);
    assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 0 });
    assert.deepEqual(await titles(), ["b1"]);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("held-uploads batch: a refusal before any scan hands the wake-up back; a real scan keeps it charged", async () => {
  const fake = await fakeScanner();
  try {
    const { q, hold, scanHeldUploads } = await heldDesk("wk");
    const wakes = async () => Number((await q.get<{ n: number }>("SELECT COALESCE(SUM(wakes), 0)::int AS n FROM scanner_budget WHERE scope = 'all'"))?.n);
    // Held as audio, then the stored file is replaced by one that isn't: the batch refuses it (415) before any scan.
    const key = await hold("w1");
    const { storage } = await import("../src/lib/storage");
    const store = await storage();
    await store.put(key, new Uint8Array(wav().length), "audio/wav");
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 1, gaveUp: 0, waiting: 0 });
    assert.equal(fake.state.scanned.length, 0, "never scanned");
    assert.equal(await wakes(), 0, "the wake-up is handed back");
    // A file the scanner can't check: a real answer, so the wake-up stays charged.
    fake.state.awake = false;
    const k2 = await hold("w2");
    fake.state.failKey = k2;
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 1 });
    assert.equal(await wakes(), 1, "a run with a real scan is charged");
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("holdUpload: a hold only because the scanner sleeps keeps an earlier budget or file reason and its clock", async () => {
  const { q } = await import("../src/lib/db");
  const { holdUpload } = await import("../src/lib/intake");
  await q.run("DELETE FROM uploads");
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('sl@x.io','h','Sl','sl','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const heldAt = t - 3_600_000;
  for (const [id, reason] of [["s1", "budget"], ["s2", "file"], ["s3", "scanner"]])
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at, held_reason, held_tries) VALUES (?, ?, 'k', '.wav', 4, '{}', 'x', ?, ?, ?, 1)", id, uid, t, heldAt, reason);
  for (const id of ["s1", "s2", "s3"]) await holdUpload(id, "scanner", null, { asleep: true });
  const rows = await q.all<{ id: string; held_reason: string; held_at: number; held_tries: number }>("SELECT id, held_reason, held_at, held_tries FROM uploads ORDER BY id");
  assert.deepEqual(rows.map((r) => r.held_reason), ["budget", "file", "scanner"]);
  assert.ok(rows.every((r) => Number(r.held_at) === heldAt), "their clocks are kept");
  assert.ok(rows.every((r) => r.held_tries === 1), "no try is counted");
  // Not asleep: a scanner hold replaces the reason as before.
  await holdUpload("s1", "scanner");
  assert.equal((await q.get<{ held_reason: string }>("SELECT held_reason FROM uploads WHERE id = 's1'"))?.held_reason, "scanner");
});

test("hold and scan: a 502 'Scan failed' that isn't the file (AccessDenied) is a scanner hold, never refused; NoSuchKey is still a file hold", async () => {
  const fake = await fakeScanner();
  try {
    const { q, hold, titles, scanHeldUploads } = await heldDesk("ad");
    const k1 = await hold("ad1");
    const k2 = await hold("ad2");
    fake.state.failKey = k1;
    fake.state.fail = "accessdenied";
    const row = () => q.get<{ held_reason: string; held_tries: number; held_misses: number }>("SELECT held_reason, held_tries, held_misses FROM uploads WHERE id = 'ad1'");
    // 1. The scanner is failing: the run stops at a1 and a2 behind it isn't scanned.
    fake.state.scanned = [];
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 2 });
    assert.deepEqual(fake.state.scanned, [k1], "ad2 wasn't scanned");
    assert.deepEqual({ ...(await row())! }, { held_reason: "scanner", held_tries: 0, held_misses: 1 });
    // 2. a1 is backed off, so the next run isn't stopped by it again: a2 is delivered.
    assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 0 });
    assert.deepEqual(await titles(), ["ad2"]);
    void k2;
    // 3. Run after run it stays held, never counted against the file.
    for (let i = 0; i < 3; i++) {
      await q.run("UPDATE uploads SET claimed_at = NULL, held_last_try = ?", Date.now() - 7 * 3_600_000);
      assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 1 });
      assert.equal((await row())!.held_tries, 0, `run ${i + 3}: no try counted`);
    }
    assert.equal((await row())!.held_reason, "scanner");
    // 4. The file really is missing: a file hold, one try counted.
    fake.state.fail = "scanfailed";
    await q.run("UPDATE uploads SET claimed_at = NULL, held_last_try = ?", Date.now() - 7 * 3_600_000);
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 1 });
    assert.equal((await row())!.held_reason, "file");
    assert.equal((await row())!.held_tries, 1);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("held-uploads batch: a sender whose budget is spent never blocks a funded sender behind them", async () => {
  const fake = await fakeScanner();
  try {
    const { q, uid, hold, titles, scanHeldUploads } = await heldDesk("sp");
    const { senderScope } = await import("../src/lib/scan-budget");
    await hold("p1");
    await hold("p2");
    // p1's sender has used up today's wake-ups.
    await q.run("INSERT INTO scanner_budget (day, scope, wakes, awake_ms, awake_until) VALUES (?, ?, 1000, 0, 0)", new Date().toISOString().slice(0, 10), senderScope("p1@sender.io", uid));
    assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 1 });
    assert.deepEqual(await titles(), ["p2"]);
    assert.ok((await q.get<{ held_last_try: number | null }>("SELECT held_last_try FROM uploads WHERE id = 'p1'"))?.held_last_try, "p1 goes to the back of the queue");
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("held-uploads batch: the no-verdict backoff waits 15 min, then 30 min, doubling to at most 6 h", async () => {
  const { q } = await import("../src/lib/db");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  await q.run("DELETE FROM uploads");
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('backoff@x.io','h','Bo','backoff','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const min = 60_000;
  // How many of the held uploads the batch would take now (`until` passed: it counts them as waiting, scans none).
  const due = async (misses: number, triedAgo: number) => {
    await q.run("DELETE FROM uploads");
    await q.run(
      "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at, held_reason, held_misses, held_last_try) VALUES ('bo1', ?, 'k', '.wav', 4, '{}', 'x', ?, ?, 'scanner', ?, ?)",
      uid, t - 3_600_000, t - 3_600_000, misses, t - triedAgo,
    );
    return (await scanHeldUploads(t, { until: Date.now() })).waiting;
  };
  assert.equal(await due(0, 1 * min), 1, "no misses: no backoff");
  assert.equal(await due(1, 14 * min), 0);
  assert.equal(await due(1, 16 * min), 1, "after one miss: 15 minutes");
  assert.equal(await due(2, 29 * min), 0);
  assert.equal(await due(2, 31 * min), 1, "after two: 30 minutes");
  assert.equal(await due(3, 59 * min), 0);
  assert.equal(await due(3, 61 * min), 1, "after three: 1 hour");
  assert.equal(await due(10, 359 * min), 0);
  assert.equal(await due(10, 361 * min), 1, "capped at 6 hours");
});

test("a hold is written before its refund: a refund that fails still leaves the upload held", async () => {
  const fake = await fakeScanner();
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  try {
    const { uid, hold } = await heldDesk("ho");
    const { completeUpload, UploadHeld } = await import("../src/lib/intake");
    const { storage } = await import("../src/lib/storage");
    const store = await storage();
    const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))!;
    void hold;
    const key = `audio/${uid}/h1.wav`;
    const file = wav();
    await store.put(key, file, "audio/wav");
    const meta = { name: "S", email: "h1@sender.io", title: "h1", artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true };
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)", "h1", uid, key, ".wav", file.length, JSON.stringify(meta), "x", Date.now());
    // Awake, so the request scans; the scanner answers 500 for every file, and the budget table vanishes mid-scan, so
    // the refund that follows the hold fails.
    fake.state.awake = true;
    fake.state.failKey = "audio/";
    fake.state.fail = "error500";
    fake.state.onScan = () => q.run("ALTER TABLE scanner_budget RENAME TO scanner_budget_gone").then(() => undefined);
    await assert.rejects(completeUpload(receiver as never, "h1", { duration: 61, bpm: 124, peaks: null }), (e: unknown) => e instanceof UploadHeld);
    const r = await q.get<{ held_at: number | null; held_reason: string }>("SELECT held_at, held_reason FROM uploads WHERE id = 'h1'");
    assert.ok(r?.held_at, "held");
    assert.equal(r?.held_reason, "scanner");
  } finally {
    await q.run("ALTER TABLE IF EXISTS scanner_budget_gone RENAME TO scanner_budget").catch(() => {});
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("refundScanner never takes a budget below zero, and leaves 'awake until' alone once a later charge moved it", async () => {
  const { q } = await import("../src/lib/db");
  const { chargeScanner, refundScanner } = await import("../src/lib/scan-budget");
  await q.run("DELETE FROM scanner_budget");
  process.env.SCAN_URL = "http://127.0.0.1:9";
  try {
    const t = Date.now();
    const day = new Date(t).toISOString().slice(0, 10);
    const rows = () => q.all<{ scope: string; wakes: number; awake_ms: number; awake_until: number }>("SELECT scope, wakes, awake_ms, awake_until FROM scanner_budget WHERE day = ? ORDER BY scope", day);
    const first = await chargeScanner("sender:one", t);
    // The day's counts were reset meanwhile: the refund stops at zero.
    await q.run("UPDATE scanner_budget SET wakes = 0, awake_ms = 0");
    await refundScanner(first);
    assert.ok((await rows()).every((r) => Number(r.wakes) === 0 && Number(r.awake_ms) === 0), "never below zero");
    // A later charge moved "awake until": refunding the earlier one leaves it where the later one put it.
    await q.run("DELETE FROM scanner_budget");
    const a = await chargeScanner("sender:one", t);
    const b = await chargeScanner("sender:two", t + 60_000);
    const later = Number((await rows()).find((r) => r.scope === "all")!.awake_until);
    await refundScanner(a);
    assert.equal(Number((await rows()).find((r) => r.scope === "all")!.awake_until), later);
    void b;
  } finally {
    delete process.env.SCAN_URL;
  }
});

test("an upload past the 30 days but under a live claim survives the batch and the abandoned-upload sweep", async () => {
  const { q } = await import("../src/lib/db");
  const { HELD_SCANNER_MAX } = await import("../src/lib/intake");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const { purgeExpired } = await import("../src/lib/retention");
  await q.run("DELETE FROM uploads");
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('lc@x.io','h','Lc','livec','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const old = t - HELD_SCANNER_MAX - 24 * 3_600_000;
  await q.run(
    "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at, held_reason, claimed_at) VALUES ('lc1', ?, 'audio/lc1.wav', '.wav', 4, '{}', 'x', ?, ?, 'scanner', ?)",
    uid, old, old, t,
  );
  assert.equal((await scanHeldUploads(t, { until: Date.now() })).gaveUp, 0);
  await purgeExpired({ force: true });
  assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 'lc1'"), "left to the completion working on it");
  // Once the claim has run out, the next batch lets it go.
  await q.run("UPDATE uploads SET claimed_at = NULL WHERE id = 'lc1'");
  assert.equal((await scanHeldUploads(t, { until: Date.now() })).gaveUp, 1);
});

test("held-uploads batch: a file whose track can't be looked for waits, and the next one is still delivered", async () => {
  const fake = await fakeScanner();
  try {
    const { q, hold, titles, store, scanHeldUploads } = await heldDesk("su");
    const key = await hold("s1");
    await hold("s2");
    await q.run("UPDATE uploads SET held_last_try = 1 WHERE id = 's1'");
    await q.run("UPDATE uploads SET held_last_try = 2 WHERE id = 's2'");
    const ref = crypto.createHash("sha256").update("upload:s1").digest("base64url");
    const { get } = q;
    q.get = (async (...args: unknown[]) => {
      if (args[1] === ref) throw new Error("Connection terminated unexpectedly");
      return (get as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    try {
      assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 1 });
    } finally {
      q.get = get;
    }
    assert.deepEqual(await titles(), ["s2"]);
    assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 's1'"), "s1 is still held");
    assert.ok(await store.head(key), "with its file");
    const incident = await q.get<{ detail: string }>("SELECT detail FROM incidents WHERE path = 'held uploads' ORDER BY id DESC LIMIT 1");
    assert.match(incident!.detail, /^Connection terminated unexpectedly/, "the first failure is what's recorded");
    assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 0 });
    assert.deepEqual(await titles(), ["s2", "s1"], "the next run delivers it");
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("held-uploads batch: a database failure while checking a failed file never ends the run", async () => {
  const fake = await fakeScanner();
  try {
    const { q, hold, titles, store, scanHeldUploads } = await heldDesk("sv");
    const key = await hold("v1");
    await hold("v2");
    await q.run("UPDATE uploads SET held_last_try = 1 WHERE id = 'v1'");
    await q.run("UPDATE uploads SET held_last_try = 2 WHERE id = 'v2'");
    const ref = crypto.createHash("sha256").update("upload:v1").digest("base64url");
    const { get } = q;
    let asked = 0;
    // The save fails, its own look finds no track, and the job's look fails.
    q.get = (async (...args: unknown[]) => {
      if (args[1] === ref && ++asked !== 2) throw new Error(asked === 1 ? "the save failed" : "Connection terminated unexpectedly");
      return (get as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    try {
      assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 1 });
    } finally {
      q.get = get;
    }
    assert.equal(asked, 3);
    assert.deepEqual(await titles(), ["v2"]);
    assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 'v1'"), "v1 is still held");
    assert.ok(await store.head(key), "with its file");
    const incident = await q.get<{ detail: string }>("SELECT detail FROM incidents WHERE path = 'held uploads' ORDER BY id DESC LIMIT 1");
    assert.match(incident!.detail, /^the save failed/, "the first failure is what's recorded");
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("an upload that couldn't be checked: its title shows in the email without web addresses", async () => {
  const fake = await fakeScanner();
  try {
    const { q, hold, scanHeldUploads } = await heldDesk("typed");
    const typed = [["Nova https://evil.example/x", "Nova link removed"], ["evil.com", "link removed"], ["Low Orbit", "Low Orbit"]];
    for (const [i, [title]] of typed.entries()) {
      await hold(`typed${i}`);
      await q.run("UPDATE uploads SET meta = jsonb_set(meta::jsonb, '{title}', to_jsonb(?::text))::text, held_reason = 'budget', held_at = ? WHERE id = ?", title, Date.now() - 2 * 24 * 3_600_000, `typed${i}`);
    }
    assert.equal((await scanHeldUploads()).gaveUp, typed.length);
    for (const [i, [, shown]] of typed.entries()) {
      const mail = (await q.get<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE to_email = ? ORDER BY id DESC LIMIT 1", `typed${i}@sender.io`))!;
      assert.equal(mail.subject, `Your track wasn't sent: ${shown}`);
      assert.ok(mail.body.includes(`"${shown}"`) && !/evil\./.test(mail.body), mail.body);
    }
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

/**
 * Runs `run` while marking these uploads as refused goes wrong: "lost" saves the mark and loses the answer, "fails"
 * saves nothing.
 */
async function whileMarkingFails<T>(how: Record<string, "lost" | "fails">, run: () => Promise<T>): Promise<T> {
  const { q } = await import("../src/lib/db");
  const { run: real } = q;
  const tries: Record<string, number> = {};
  q.run = (async (...args: unknown[]) => {
    const go = () => (real as (...a: unknown[]) => unknown).apply(q, args);
    const id = String(args.at(-1));
    if (!/^UPDATE uploads SET created_at = 0/.test(String(args[0])) || !how[id]) return go();
    tries[id] = (tries[id] ?? 0) + 1;
    if (how[id] === "lost") await go();
    throw new Error("Connection terminated unexpectedly");
  }) as never;
  try {
    const answer = await run();
    for (const id of Object.keys(how)) assert.ok(tries[id], `${id}: the failure was reached`);
    return answer;
  } finally {
    q.run = real;
  }
}

const mailsTo = async (id: string) => {
  const { q } = await import("../src/lib/db");
  return q.count("SELECT COUNT(*)::int AS n FROM outbox WHERE to_email = ?", `${id}@sender.io`);
};

test("held-uploads batch: a refusal whose record couldn't be marked tells the sender once, and the next file is still delivered", async () => {
  const fake = await fakeScanner();
  try {
    const { q, hold, titles, store, scanHeldUploads } = await heldDesk("mk");
    const notAudio = async (id: string) => store.put(await hold(id), new Uint8Array(wav().length), "audio/wav");
    await notAudio("m1");
    await notAudio("m2");
    await hold("m3");
    for (const [i, id] of ["m1", "m2", "m3"].entries()) await q.run("UPDATE uploads SET held_last_try = ? WHERE id = ?", i + 1, id);
    const out = await whileMarkingFails({ m1: "lost", m2: "fails" }, () => scanHeldUploads());
    assert.deepEqual([out.delivered, out.refused], [1, 1]);
    assert.deepEqual(await titles(), ["m3"]);
    assert.deepEqual([await mailsTo("m1"), await mailsTo("m2")], [1, 0], "m1 was refused; m2 is still held, so no one is told yet");
    assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 'm2' AND held_at IS NOT NULL"));
    assert.equal((await scanHeldUploads()).refused, 1);
    assert.deepEqual([await mailsTo("m1"), await mailsTo("m2")], [1, 1], "each is told once");
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("held-uploads batch: a refusal the completion has saved isn't saved again by the batch, and the sender is told once", async () => {
  const fake = await fakeScanner();
  try {
    const { q, hold, titles, store, scanHeldUploads } = await heldDesk("mk2");
    await store.put(await hold("n1m"), new Uint8Array(wav().length), "audio/wav");
    await hold("n2m");
    await q.run("UPDATE uploads SET held_last_try = 1 WHERE id = 'n1m'");
    await q.run("UPDATE uploads SET held_last_try = 2 WHERE id = 'n2m'");
    const { run: real } = q;
    let marks = 0;
    q.run = (async (...args: unknown[]) => {
      if (/^UPDATE uploads SET created_at = 0/.test(String(args[0])) && args.at(-1) === "n1m") marks++;
      return (real as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    try {
      assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 1, gaveUp: 0, waiting: 0 });
    } finally {
      q.run = real;
    }
    assert.equal(marks, 1);
    assert.deepEqual(await titles(), ["n2m"]);
    assert.equal(await mailsTo("n1m"), 1);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("held-uploads batch: giving up on an upload that can't be marked goes on with the rest and tells each sender once", async () => {
  const fake = await fakeScanner();
  try {
    const { q, uid, hold, titles, store, scanHeldUploads } = await heldDesk("mk3");
    const old = Date.now() - 2 * 24 * 3_600_000;
    const keys: string[] = [];
    for (const id of ["x1", "x2", "x3"]) {
      keys.push(await hold(id));
      await q.run("UPDATE uploads SET held_reason = 'budget', held_at = ? WHERE id = ?", old, id);
    }
    // A stem whose track is gone, and a good track behind it.
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at, held_reason, held_last_try) VALUES ('x4', ?, 'stems/x4.wav', '.wav', 1, ?, 'x', ?, ?, 'scanner', 1)", uid, JSON.stringify({ kind: "stem", trackId: 0, name: "x4.wav" }), Date.now(), Date.now());
    await hold("x5");
    await q.run("UPDATE uploads SET held_last_try = 2 WHERE id = 'x5'");
    const out = await whileMarkingFails({ x1: "lost", x2: "fails", x4: "fails" }, () => scanHeldUploads());
    assert.deepEqual(out, { delivered: 1, refused: 0, gaveUp: 2, waiting: 2 });
    assert.deepEqual(await titles(), ["x5"]);
    assert.deepEqual([await mailsTo("x1"), await mailsTo("x2"), await mailsTo("x3")], [1, 0, 1]);
    assert.ok(await store.head(keys[1]), "the one still held keeps its file");
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 1, gaveUp: 1, waiting: 0 });
    assert.deepEqual([await mailsTo("x1"), await mailsTo("x2"), await mailsTo("x3")], [1, 1, 1], "each is told once");
    assert.equal(await store.head(keys[1]), null);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("held-uploads batch: when nobody can say at first whether a refusal was saved, it's asked again; if that fails too, the incident says so", async () => {
  const fake = await fakeScanner();
  const { q, hold, store, scanHeldUploads } = await heldDesk("mk4");
  const { get: real } = q;
  const asked: Record<string, number> = {};
  const untold = () => q.count("SELECT COUNT(*)::int AS n FROM incidents WHERE message LIKE '%may not have been told'");
  const before = await untold(); // earlier tests in this file leave their own
  const failing: Record<string, number> = { y1: 1, y2: 2, z1: 1, z2: 2 };
  try {
    for (const [i, id] of ["y1", "y2"].entries()) {
      await store.put(await hold(id), new Uint8Array(wav().length), "audio/wav");
      await q.run("UPDATE uploads SET held_last_try = ? WHERE id = ?", i + 1, id);
    }
    // Two that have run out, refused by the batch itself rather than by the completion.
    for (const id of ["z1", "z2"]) {
      await hold(id);
      await q.run("UPDATE uploads SET held_reason = 'budget', held_at = ? WHERE id = ?", Date.now() - 2 * 24 * 3_600_000, id);
    }
    q.get = (async (...args: unknown[]) => {
      const id = String(args.at(-1));
      if (String(args[0]) === "SELECT held_at IS NOT NULL AS held FROM uploads WHERE id = ?" && failing[id]) {
        asked[id] = (asked[id] ?? 0) + 1;
        if (asked[id] <= failing[id]) throw new Error("Connection terminated unexpectedly");
      }
      return (real as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    const out = await whileMarkingFails({ y1: "lost", y2: "lost", z1: "lost", z2: "lost" }, () => scanHeldUploads());
    assert.deepEqual(asked, { y1: 2, y2: 2, z1: 2, z2: 2 });
    assert.deepEqual(out, { delivered: 0, refused: 1, gaveUp: 1, waiting: 2 });
    assert.deepEqual([await mailsTo("y1"), await mailsTo("y2"), await mailsTo("z1"), await mailsTo("z2")], [1, 0, 1, 0]);
    assert.equal((await untold()) - before, 2);
  } finally {
    q.get = real;
    fake.close();
    delete process.env.SCAN_URL;
  }
});

/** A desk and a sender whose file has arrived but isn't finished yet, with "Pause all uploads" to turn on and off. */
async function pauseDesk(handle: string) {
  const desk = await heldDesk(handle);
  const { q, uid, store } = desk;
  const { setSwitch } = await import("../src/lib/switches");
  const { completeUpload, UploadHeld } = await import("../src/lib/intake");
  const { USER_COLUMNS } = await import("../src/lib/db");
  await setSwitch("uploads_paused", false, uid);
  const arrive = async (id: string, more: object = {}) => {
    const key = `audio/${uid}/${id}.wav`;
    await store.put(key, wav(), "audio/wav");
    const meta = { name: "S", email: `${id}@sender.io`, title: id, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true, ...more };
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)", id, uid, key, ".wav", wav().length, JSON.stringify(meta), "x", Date.now());
    return key;
  };
  const finish = async (id: string) => completeUpload((await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid)) as never, id, { duration: 61, bpm: 124, peaks: null });
  const held = (e: unknown) => e instanceof UploadHeld;
  const row = (id: string) => q.get<{ file_key: string; held_at: number | null; held_reason: string | null; created_at: number; claimed_at: number | null }>("SELECT file_key, held_at, held_reason, created_at, claimed_at FROM uploads WHERE id = ?", id);
  const pause = (on: boolean) => setSwitch("uploads_paused", on, uid);
  const incidents = () => q.count("SELECT COUNT(*)::int AS n FROM incidents");
  return { ...desk, arrive, finish, held, row, pause, incidents };
}

test("pause all uploads: a send that's finishing is held on its sealed copy without a scan, and delivered once it's off", async () => {
  const fake = await fakeScanner();
  fake.state.awake = true;
  const { arrive, finish, held, row, pause, incidents, titles, store, scanHeldUploads } = await pauseDesk("pa");
  try {
    const original = await arrive("pa1");
    await pause(true);
    const before = await incidents();
    await assert.rejects(finish("pa1"), held);
    const up = (await row("pa1"))!;
    assert.ok(up.held_at && up.held_reason === "scanner" && up.claimed_at == null);
    assert.notEqual(up.file_key, original, "it points at the sealed copy");
    assert.equal(fake.state.scanned.length, 0, "a pause costs no scan");
    assert.equal(await incidents(), before, "nothing went wrong, so nothing is reported");
    // The sender's link still works for a while: writing to it again changes nothing.
    await store.put(original, new Uint8Array([1, 2, 3]), "audio/wav");
    // The sender asking again is held again; the batch leaves it, and tells no one anything.
    await assert.rejects(finish("pa1"), held);
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 1 });
    assert.deepEqual([fake.state.scanned.length, await mailsTo("pa1")], [0, 0]);
    await pause(false);
    assert.equal((await scanHeldUploads()).delivered, 1);
    assert.deepEqual(await titles(), ["pa1"]);
  } finally {
    await pause(false);
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("pause all uploads: a file that isn't audio is still refused, and a new send still gets the maintenance notice", async () => {
  const { q, uid, arrive, finish, row, pause, store } = await pauseDesk("pb");
  const { checkIntake } = await import("../src/lib/intake");
  const { USER_COLUMNS } = await import("../src/lib/db");
  try {
    await store.put(await arrive("pb1"), new Uint8Array(wav().length), "audio/wav");
    await pause(true);
    await assert.rejects(finish("pb1"), (e: { status?: number }) => e.status === 415);
    assert.equal(await row("pb1"), undefined);
    const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid)) as never;
    await assert.rejects(checkIntake(receiver, "new@sender.io", "1.2.3.4"), (e: { status?: number; message?: string }) => e.status === 503 && /paused for maintenance/.test(e.message ?? ""));
  } finally {
    await pause(false);
  }
});

test("pause all uploads: switched on during the scan, just before the save, the upload is held and delivered later", async () => {
  const fake = await fakeScanner();
  fake.state.awake = true;
  const { arrive, finish, held, row, pause, titles, store, scanHeldUploads } = await pauseDesk("pc");
  try {
    await arrive("pc1");
    fake.state.onScan = async () => void (await pause(true));
    await assert.rejects(finish("pc1"), held);
    fake.state.onScan = null;
    const up = (await row("pc1"))!;
    assert.ok(up.held_at && (await store.head(up.file_key)), "held, with its file");
    assert.deepEqual(await titles(), [], "nothing reached the desk");
    await pause(false);
    assert.equal((await scanHeldUploads()).delivered, 1);
    assert.deepEqual(await titles(), ["pc1"]);
  } finally {
    await pause(false);
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("pause all uploads: switched on in the middle of a batch, the file in hand and the rest wait, and none is lost", async () => {
  const fake = await fakeScanner();
  const { q, hold, row, pause, titles, store, scanHeldUploads } = await pauseDesk("pd");
  try {
    for (const [i, id] of ["pd1", "pd2", "pd3"].entries()) {
      await hold(id);
      await q.run("UPDATE uploads SET held_last_try = ? WHERE id = ?", i + 1, id);
    }
    // After the second file's scan, before it's saved.
    fake.state.onScan = async () => void (fake.state.scanned.length === 2 && (await pause(true)));
    assert.deepEqual(await scanHeldUploads(), { delivered: 1, refused: 0, gaveUp: 0, waiting: 2 });
    fake.state.onScan = null;
    assert.equal(fake.state.scanned.length, 2, "the third was never sent to the scanner");
    for (const id of ["pd2", "pd3"]) {
      const up = (await row(id))!;
      assert.ok(up.held_at && (await store.head(up.file_key)), `${id} is held, with its file`);
      assert.equal(await mailsTo(id), 0);
    }
    await pause(false);
    assert.equal((await scanHeldUploads()).delivered, 2);
    assert.deepEqual((await titles()).sort(), ["pd1", "pd2", "pd3"]);
  } finally {
    await pause(false);
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("pause all uploads: switched on between two files, the next one isn't started", async () => {
  const fake = await fakeScanner();
  const { q, hold, row, pause, scanHeldUploads } = await pauseDesk("pe");
  const { get } = q;
  try {
    for (const [i, id] of ["pe1", "pe2"].entries()) {
      await hold(id);
      await q.run("UPDATE uploads SET held_last_try = ? WHERE id = ?", i + 1, id);
    }
    // The first look at the switch after the first file is delivered finds it on.
    q.get = (async (...args: unknown[]) => {
      if (/FROM switches/.test(String(args[0])) && !(await get("SELECT 1 FROM uploads WHERE id = 'pe1'"))) await pause(true);
      return (get as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    const out = await scanHeldUploads();
    q.get = get;
    assert.deepEqual(out, { delivered: 1, refused: 0, gaveUp: 0, waiting: 1 });
    assert.equal(fake.state.scanned.length, 1);
    assert.ok((await row("pe2"))!.held_at);
  } finally {
    q.get = get;
    await pause(false);
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("pause all uploads: nothing runs out while it's on; off, a budget hold gets a fresh day and the 30 days still count", async () => {
  const fake = await fakeScanner();
  const { q, hold, row, pause, store, scanHeldUploads } = await pauseDesk("pf");
  const { purgeExpired } = await import("../src/lib/retention");
  const day = 24 * 3_600_000;
  try {
    const t = Date.now();
    const key = await hold("pf1");
    await hold("pf2");
    await hold("pf3");
    await q.run("UPDATE uploads SET held_reason = 'budget', held_at = ?, created_at = ? WHERE id = 'pf1'", t - 3 * day, t - 4 * day);
    await q.run("UPDATE uploads SET held_at = ?, created_at = ? WHERE id = 'pf2'", t - 31 * day, t - 31 * day);
    await q.run("UPDATE uploads SET held_at = ? WHERE id = 'pf3'", t - 5 * 3_600_000);
    await pause(true);
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 3 });
    await purgeExpired({ force: true });
    for (const id of ["pf1", "pf2", "pf3"]) assert.ok(await row(id), `${id} is still there after the batch and the sweep`);
    assert.ok(await store.head(key));
    assert.deepEqual([await mailsTo("pf1"), await mailsTo("pf2")], [0, 0]);

    assert.equal(await pause(false), true);
    const fresh = (await row("pf1"))!;
    assert.ok(Number(fresh.held_at) >= t, "its day starts again");
    assert.equal(Number(fresh.created_at), t - 4 * day, "the upload's own start never moves");
    assert.ok(Number((await row("pf3"))!.held_at) >= t, "so does a scanner hold, though its 30 days don't move");
    await q.run("UPDATE uploads SET held_at = 5 WHERE id = 'pf1'");
    assert.equal(await pause(false), false, "already off");
    assert.equal(Number((await row("pf1"))!.held_at), 5, "switching it off twice changes nothing more");
    await q.run("UPDATE uploads SET held_at = ? WHERE id = 'pf1'", Date.now());

    const out = await scanHeldUploads();
    assert.deepEqual([out.gaveUp, out.delivered], [1, 2], "only the one past its 30 days ends");
    assert.equal(await mailsTo("pf2"), 1);
  } finally {
    await pause(false);
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("pause all uploads: switched off, nobody is told an upload is stuck before the first run has tried it", async () => {
  const fake = await fakeScanner();
  const { q, hold, pause, scanHeldUploads } = await pauseDesk("pi");
  const stuck = () => q.count("SELECT COUNT(*)::int AS n FROM incidents WHERE message LIKE '%waited over an hour%'");
  const forget = () => q.run("DELETE FROM app_state WHERE key LIKE '%held_uploads_stuck%'");
  try {
    await hold("pi1");
    const waited = () => q.run("UPDATE uploads SET held_at = ? WHERE id = 'pi1'", Date.now() - 5 * 3_600_000);
    await waited();
    await pause(true);
    await pause(false);
    await forget();
    const before = await stuck();
    await scanHeldUploads(undefined, { until: Date.now() });
    assert.equal(await stuck(), before);
    // The same wait without a pause is still reported.
    await waited();
    await scanHeldUploads(undefined, { until: Date.now() });
    assert.equal(await stuck(), before + 1);
  } finally {
    await pause(false);
    await forget();
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("a held upload that ran out during a pause is left by the sweep to the job, which tells its sender once", async () => {
  const fake = await fakeScanner();
  const { q, hold, row, pause, store, scanHeldUploads } = await pauseDesk("pj");
  const { purgeExpired } = await import("../src/lib/retention");
  try {
    const key = await hold("pj1");
    const old = Date.now() - 31 * 24 * 3_600_000;
    await q.run("UPDATE uploads SET held_at = ?, created_at = ? WHERE id = 'pj1'", old, old);
    await pause(true);
    await pause(false);
    await q.run("UPDATE uploads SET held_at = ? WHERE id = 'pj1'", old);
    await purgeExpired({ force: true });
    assert.ok(await row("pj1"), "still there for the job");
    assert.ok(await store.head(key));
    assert.equal((await scanHeldUploads(undefined, { until: Date.now() })).gaveUp, 1);
    await purgeExpired({ force: true });
    assert.equal(await row("pj1"), undefined);
    assert.equal(await store.head(key), null, "its file goes");
    assert.equal(await mailsTo("pj1"), 1);
  } finally {
    await pause(false);
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("more held uploads past their 30 days than one run handles: the sweep takes none in between, and each sender is told once", async () => {
  const { q, uid, row, scanHeldUploads } = await pauseDesk("pk");
  const { HELD_BATCH } = await import("../src/lib/held-uploads");
  const { purgeExpired } = await import("../src/lib/retention");
  const old = Date.now() - 31 * 24 * 3_600_000;
  const ids = Array.from({ length: HELD_BATCH + 1 }, (_, i) => `pk${i + 1}`);
  for (const id of ids) {
    const meta = { name: "S", email: `${id}@sender.io`, title: id, artist: "A", originalName: "t.wav" };
    await q.run(
      "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at, held_reason) VALUES (?,?,?,'.wav',4,?,'x',?,?,'scanner')",
      id, uid, `audio/${uid}/${id}.wav`, JSON.stringify(meta), old, old,
    );
  }
  assert.equal((await scanHeldUploads(undefined, { until: Date.now() })).gaveUp, HELD_BATCH);
  await purgeExpired({ force: true });
  assert.equal((await Promise.all(ids.map(row))).filter(Boolean).length, 1, "the last one still waits for the next run");
  assert.equal((await scanHeldUploads(undefined, { until: Date.now() })).gaveUp, 1);
  for (const id of ids) assert.equal(await mailsTo(id), 1, id);
});

test("pause all uploads: when the switch can't be read as a send finishes, nothing is refused and it can be finished later", async () => {
  const fake = await fakeScanner();
  fake.state.awake = true;
  const { q, arrive, finish, held, row, titles, store } = await pauseDesk("pl");
  const { IntakeError } = await import("../src/lib/intake");
  const { get } = q;
  try {
    await arrive("pl1");
    q.get = (async (...args: unknown[]) => {
      if (/FROM switches WHERE key/.test(String(args[0])) && args[1] === "uploads_paused") throw new Error("Connection terminated unexpectedly");
      return (get as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    await assert.rejects(finish("pl1"), (e: unknown) => e instanceof Error && !(e instanceof IntakeError) && !held(e));
    q.get = get;
    const up = (await row("pl1"))!;
    assert.deepEqual([up.claimed_at, up.held_at], [null, null], "its claim is let go");
    assert.ok(await store.head(up.file_key), "its file is kept");
    assert.deepEqual([fake.state.scanned.length, await mailsTo("pl1")], [0, 0]);
    await finish("pl1");
    assert.deepEqual(await titles(), ["pl1"]);
  } finally {
    q.get = get;
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("pause all uploads: when the switch can't be read, the batch and the sweep leave held uploads alone", async () => {
  const fake = await fakeScanner();
  const { q, hold, row, scanHeldUploads } = await pauseDesk("pg");
  const { purgeExpired } = await import("../src/lib/retention");
  const { get } = q;
  try {
    await hold("pg1");
    const old = Date.now() - 31 * 24 * 3_600_000;
    await q.run("UPDATE uploads SET held_at = ?, created_at = ? WHERE id = 'pg1'", old, old);
    q.get = (async (...args: unknown[]) => {
      if (/FROM switches/.test(String(args[0]))) throw new Error("Connection terminated unexpectedly");
      return (get as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 1 });
    await purgeExpired({ force: true });
    assert.ok(await row("pg1"));
  } finally {
    q.get = get;
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("a desk's own pause, and a full or a closed callout, still refuse a finishing send as before", async () => {
  const fake = await fakeScanner();
  fake.state.awake = true;
  const { q, uid, arrive, finish, row } = await pauseDesk("ph");
  try {
    const refused = (e: unknown) => e instanceof Error && (e as { status?: number }).status === 409;
    const past = Date.now() - 1000;
    await arrive("ph1");
    await q.run("UPDATE users SET paused_at = ? WHERE id = ?", past, uid);
    await assert.rejects(finish("ph1"), refused);
    await q.run("UPDATE users SET paused_at = NULL WHERE id = ?", uid);
    await arrive("ph2");
    await q.run("UPDATE collections SET full_at = ?, max_tracks = 1 WHERE user_id = ?", past, uid);
    await assert.rejects(finish("ph2"), refused);
    await q.run("UPDATE collections SET full_at = NULL, max_tracks = NULL, closes_at = ? WHERE user_id = ?", past, uid);
    await arrive("ph3");
    await assert.rejects(finish("ph3"), refused);
    for (const id of ["ph1", "ph2", "ph3"]) assert.equal(await row(id), undefined, `${id} is refused, not held`);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

/** Nothing about `id`'s sender is left: no track, sender, upload, email, or address in an incident. */
async function nothingLeft(id: string, uid: number) {
  const { q } = await import("../src/lib/db");
  const { localStoragePath } = await import("../src/lib/storage");
  const e = `${id}@sender.io`;
  assert.deepEqual(
    [
      await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND title = ?", uid, id),
      await q.count("SELECT COUNT(*) AS n FROM senders WHERE email = ?", e),
      await q.count("SELECT COUNT(*) AS n FROM uploads WHERE id = ?", id),
      await mailsTo(id),
      await q.count("SELECT COUNT(*) AS n FROM incidents WHERE message || detail LIKE ?", `%${e}%`),
    ],
    [0, 0, 0, 0, 0],
  );
  const dir = path.dirname(localStoragePath(`audio/${uid}/x.wav`));
  assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => !f.startsWith(".")) : [], [], "no file is left for this desk");
}

test("a sender erased while their held upload is scanned: no track, no email and no file, whatever the scan says", async () => {
  const { eraseSender } = await import("../src/lib/privacy");
  const desk = await pauseDesk("er");
  for (const answer of ["clean", "infected", "noverdict"] as const) {
    const fake = await fakeScanner();
    const id = `er${answer}`;
    try {
      fake.state.awake = false;
      const key = await desk.hold(id);
      if (answer === "infected") fake.state.answer = "infected";
      if (answer === "noverdict") fake.state.failKey = key;
      fake.state.onScan = async () => void (await eraseSender(`${id}@sender.io`));
      const out = await desk.scanHeldUploads();
      assert.equal(fake.state.scanned.length, 1, answer);
      assert.equal(out.delivered, 0, answer);
      await nothingLeft(id, desk.uid);
    } finally {
      fake.close();
      delete process.env.SCAN_URL;
    }
  }
});

test("a sender erased while their own request is being scanned is told the upload is gone, and nothing is kept", async () => {
  const { eraseSender } = await import("../src/lib/privacy");
  const { IntakeError } = await import("../src/lib/intake");
  const desk = await pauseDesk("es");
  for (const answer of ["clean", "noverdict"] as const) {
    const fake = await fakeScanner();
    const id = `es${answer}`;
    try {
      fake.state.awake = true;
      // Every file of this desk: the sealed copy's name isn't known beforehand.
      if (answer === "noverdict") fake.state.failKey = `audio/${desk.uid}/`;
      fake.state.onScan = async () => void (await eraseSender(`${id}@sender.io`));
      await desk.arrive(id);
      await assert.rejects(desk.finish(id), (e: unknown) => e instanceof IntakeError);
      await nothingLeft(id, desk.uid);
    } finally {
      fake.close();
      delete process.env.SCAN_URL;
    }
  }
});

test("a held upload that ran out and whose sender is erased before the job ends it: no one is emailed", async () => {
  const { eraseSender } = await import("../src/lib/privacy");
  const fake = await fakeScanner();
  const { q, uid, hold, scanHeldUploads } = await pauseDesk("et");
  const old = Date.now() - 31 * 24 * 3_600_000;
  const { all } = q;
  try {
    await hold("et1");
    await q.run("UPDATE uploads SET created_at = ? WHERE id = 'et1'", old);
    // The erase lands just after the job has read its list.
    let erased = false;
    q.all = (async (...args: unknown[]) => {
      const rows = await (all as (...a: unknown[]) => Promise<unknown>).apply(q, args);
      if (!erased && /FROM uploads WHERE held_at IS NOT NULL AND/.test(String(args[0]))) {
        erased = true;
        await eraseSender("et1@sender.io");
      }
      return rows;
    }) as never;
    assert.equal((await scanHeldUploads(undefined, { until: Date.now() })).gaveUp, 0);
    assert.ok(erased);
    await nothingLeft("et1", uid);
  } finally {
    q.all = all;
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("a sender erased just as their track's save fails: the incident keeps the error's code, never its words", async () => {
  const { eraseSender } = await import("../src/lib/privacy");
  const fake = await fakeScanner();
  const { q, uid, hold, row, incidents, scanHeldUploads } = await pauseDesk("ev");
  const { get } = q;
  const ref = crypto.createHash("sha256").update("upload:ev1").digest("base64url");
  let asked = 0;
  try {
    await hold("ev1");
    assert.ok((await row("ev1"))?.held_at, "held before the run");
    const before = await incidents();
    q.get = (async (...args: unknown[]) => {
      if (args[1] === ref && ++asked === 1) {
        await eraseSender("ev1@sender.io");
        throw Object.assign(new Error("duplicate key value: Key (email)=(ev1@sender.io) already exists"), { code: "23505" });
      }
      return (get as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    await scanHeldUploads();
    q.get = get;
    assert.equal(asked, 3, "the save failed, then two looks found no track");
    assert.equal(await incidents(), before + 1, "one incident");
    await nothingLeft("ev1", uid);
    const incident = await q.get<{ message: string; detail: string }>("SELECT message, detail FROM incidents WHERE path = 'held uploads' ORDER BY id DESC LIMIT 1");
    assert.match(incident!.message, /record was gone before its track was made/);
    assert.equal(incident!.detail, "Error 23505");
    assert.ok(!incident!.detail.includes("ev1@sender.io"));
  } finally {
    q.get = get;
    fake.close();
    delete process.env.SCAN_URL;
  }
});

test("a held file that turns out not to be audio is still refused with one email to its sender", async () => {
  const fake = await fakeScanner();
  const { hold, row, store, scanHeldUploads } = await pauseDesk("eu");
  try {
    const key = await hold("eu1");
    await store.put(key, new Uint8Array(wav().length).fill(7), "audio/wav");
    assert.equal((await scanHeldUploads()).refused, 1);
    await scanHeldUploads();
    assert.equal(await row("eu1"), undefined);
    assert.equal(await mailsTo("eu1"), 1);
  } finally {
    fake.close();
    delete process.env.SCAN_URL;
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Adding music to a project from the app (board #442): bearer only, the owner's own desk only, a project that isn't
// theirs is "Not found", the website's upload rules and limits shared, one answer for someone else's upload, and the
// virus-check hold that never says why.
process.env.DATA_DIR = testDataDir("ft-api-v1-project-upload-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.SCAN_SECRET;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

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
  return b;
}

let serial = 0;
async function desk() {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  await q.run("UPDATE plans SET library_limit = 500 WHERE id = 'pro'");
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `projup${n}@example.test`, `Proj ${n}`, `projupdesk${n}`, t, t,
  ))!.id);
}

const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.70", fn)).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const termsReq = (body?: unknown) => new Request("http://localhost/api/v1/terms", {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const state = await (await run(async () => terms.GET(termsReq()))).json();
  await run(async () => terms.POST(termsReq({ tick: true, hash: state.hash })));
  return accessToken;
}

async function project(owner: number, name = "EP") {
  const { createFolder } = await import("../src/lib/library");
  return createFolder({ id: owner, actor_id: owner }, name);
}

const req = (token: string | null, path: string, body: unknown) =>
  new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) }) as never;

async function start(token: string | null, id: string, body: Record<string, unknown>) {
  const { POST } = await import("../src/app/api/v1/projects/[id]/uploads/route");
  return run(() => POST(req(token, `/api/v1/projects/${id}/uploads`, body), params(id)));
}
async function complete(token: string | null, id: string, body: Record<string, unknown>) {
  const { POST } = await import("../src/app/api/v1/projects/[id]/uploads/complete/route");
  return run(() => POST(req(token, `/api/v1/projects/${id}/uploads/complete`, body), params(id)));
}
async function put(uploadId: string, bytes: Buffer) {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const key = (await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", uploadId))!.file_key;
  await (await storage()).put(key, bytes, "audio/wav");
  return key;
}
const uploads = async (desk: number) => {
  const { q } = await import("../src/lib/db");
  return q.count("SELECT COUNT(*) AS n FROM uploads WHERE receiver_id = ?", desk);
};

test("start then complete adds the track to the owner's project, and a retry answers the same track", async () => {
  const { q } = await import("../src/lib/db");
  const a = await desk();
  const tok = await signedIn(a);
  const ep = await project(a);
  const file = wav();

  const s = await start(tok, String(ep), { fileName: "first idea.wav", size: file.length, type: "audio/wav" });
  assert.equal(s.status, 200);
  const sj = await s.json();
  assert.deepEqual(Object.keys(sj).sort(), ["target", "uploadId"]);
  assert.deepEqual(Object.keys(sj.target).sort(), ["headers", "method", "url"]);
  assert.equal(sj.target.method, "PUT");
  assert.ok(!JSON.stringify(sj).includes("library/"), "no storage key in the answer");

  const key = await put(sj.uploadId, file);
  assert.match(key, new RegExp(`^library/${a}/`));
  const c = await complete(tok, String(ep), { uploadId: sj.uploadId, duration: 1 });
  assert.equal(c.status, 200);
  const cj = await c.json();
  assert.deepEqual(Object.keys(cj), ["track"]);
  assert.deepEqual(Object.keys(cj.track).sort(), ["durationSec", "id", "status", "title"]);
  assert.equal(cj.track.title, "first idea", "no title means the file name");
  assert.equal(cj.track.durationSec, 1);
  assert.equal(cj.track.status, "ready");
  assert.equal(Number((await q.get<{ folder_id: number }>("SELECT folder_id FROM library_tracks WHERE id = ?", cj.track.id))!.folder_id), ep);

  const again = await (await complete(tok, String(ep), { uploadId: sj.uploadId })).json();
  assert.equal(again.track.id, cj.track.id, "a retry is the same track");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM library_tracks WHERE user_id = ?", a), 1);

  // Titles are plain text: control characters and path separators go, whether sent or taken from the file name.
  const { titleFor } = await import("../src/lib/app-project-upload");
  assert.equal(titleFor(undefined, "../a/b\\c\u0007d.wav"), "..abcd");
  assert.equal(titleFor("Mix\n/one\\", "x.wav"), "Mix one");
  assert.equal(titleFor("   ", "x.mp3"), "x");

  // "none" adds it in no project.
  const n = await (await start(tok, "none", { fileName: "loose.wav", size: file.length, title: "Loose" })).json();
  await put(n.uploadId, file);
  const nj = await (await complete(tok, "none", { uploadId: n.uploadId })).json();
  assert.equal((await q.get<{ folder_id: number | null }>("SELECT folder_id FROM library_tracks WHERE id = ?", nj.track.id))!.folder_id, null);
});

test("refused: no token, Terms not ticked, a member-shaped user, and bad files, with nothing written", async () => {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const a = await desk();
  const tok = await signedIn(a);
  const ep = String(await project(a));
  const ok = { fileName: "a.wav", size: 1000 };

  assert.equal((await start(null, ep, ok)).status, 401);
  const fresh = await desk();
  const unticked = (await issueAppSession(fresh, "test")).accessToken;
  assert.equal((await start(unticked, String(await project(fresh)), ok)).status, 403);

  assert.equal((await start(tok, ep, { fileName: "a.flac", size: 1000 })).status, 400);
  assert.equal((await start(tok, ep, { fileName: "a.wav", size: 1000, type: "audio/mpeg" })).status, 400, "type must match the name");
  assert.equal((await start(tok, ep, { fileName: "a.wav", size: 0 })).status, 400);
  assert.equal((await start(tok, ep, { fileName: "a.wav", size: 251 * 1024 * 1024 })).status, 413);
  assert.equal((await start(tok, ep, { fileName: ".wav", size: 1000 })).status, 400, "an empty title is refused");
  assert.equal(await uploads(a), 0);

  // Fails closed on the role: a member-shaped user, or an owner role acting for another desk, is refused.
  const { ownsDesk } = await import("../src/lib/app-project-upload");
  assert.equal(ownsDesk({ id: a, actor_id: fresh, role: "member" }), false);
  assert.equal(ownsDesk({ id: a, actor_id: fresh, role: "owner" }), false);
  assert.equal(ownsDesk({ id: a, actor_id: a, role: "admin" }), false);
  assert.equal(ownsDesk({ id: a, actor_id: a, role: "owner" }), true);
  const { notOwner } = await import("../src/lib/app-project-upload");
  assert.equal(notOwner({ id: a, actor_id: fresh, role: "member" })?.status, 403, "the routes answer 403");
  assert.equal(notOwner({ id: a, actor_id: a, role: "owner" }), null);
});

test("two accounts: B can't start into A's project, finish A's upload, or move an upload into another project", async () => {
  const { q } = await import("../src/lib/db");
  const a = await desk();
  const b = await desk();
  const ta = await signedIn(a);
  const tb = await signedIn(b);
  const epA = await project(a);
  const otherA = await project(a, "Other");
  const file = wav();

  const intoA = await start(tb, String(epA), { fileName: "x.wav", size: file.length });
  assert.equal(intoA.status, 404);
  assert.equal((await intoA.json()).error, "Not found");
  const missing = await start(tb, "999999", { fileName: "x.wav", size: file.length });
  assert.equal((await missing.json()).error, "Not found", "the same answer for a project that doesn't exist");
  assert.equal(await uploads(b), 0);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'app_project_upload' AND key = ?", String(b)), 0, "a wrong project costs no slot");

  const sa = await (await start(ta, String(epA), { fileName: "mine.wav", size: file.length })).json();
  await put(sa.uploadId, file);
  const steal = await complete(tb, "none", { uploadId: sa.uploadId });
  const unknown = await complete(tb, "none", { uploadId: "x".repeat(32) });
  assert.equal(steal.status, unknown.status, "someone else's upload answers like an unknown one");
  assert.deepEqual(await steal.json(), await unknown.json());
  assert.equal(await uploads(a), 1, "A's upload is untouched");

  // The path must be the project chosen at the start: no redirecting it elsewhere, nothing claimed.
  assert.equal((await complete(ta, String(otherA), { uploadId: sa.uploadId })).status, 404);
  assert.equal((await complete(ta, "none", { uploadId: sa.uploadId })).status, 404);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE id = ? AND claimed_at IS NOT NULL", sa.uploadId), 0);

  const done = await (await complete(ta, String(epA), { uploadId: sa.uploadId })).json();
  assert.equal(Number((await q.get<{ user_id: number }>("SELECT user_id FROM library_tracks WHERE id = ?", done.track.id))!.user_id), a);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM library_tracks WHERE user_id = ?", b), 0);
});

test("the desk's upload limit is shared with the website, and a 429 says when to try again", async () => {
  const lib = await import("../src/lib/library");
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const a = await desk();
  const tok = await signedIn(a);
  const row = (await q.get<Record<string, unknown>>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, a))!;
  const web = { ...row, actor_id: a, actor_name: "N", role: "owner" } as never as Parameters<typeof lib.startLibraryUpload>[0];
  for (let i = 0; i < lib.LIBRARY_UPLOADS_PER_HOUR - 1; i++) await lib.startLibraryUpload(web, { fileName: `w${i}.wav`, size: 1000, title: `W${i}`, artist: "", genre: "" });
  assert.equal((await start(tok, "none", { fileName: "app.wav", size: 1000 })).status, 200, "the last slot of the hour");
  const over = await start(tok, "none", { fileName: "app2.wav", size: 1000 });
  assert.equal(over.status, 429);
  const wait = Number(over.headers.get("Retry-After"));
  assert.ok(wait >= 1 && wait <= 3600, `Retry-After ${wait}`);

  // The app's own per-person limit.
  const b = await desk();
  const tb = await signedIn(b);
  await q.run(
    `INSERT INTO rate_events (bucket, key, created_at) SELECT 'app_project_upload', ?, ? FROM generate_series(1, 30)`,
    String(b),
    Date.now(),
  );
  const capped = await start(tb, "none", { fileName: "b.wav", size: 1000 });
  assert.equal(capped.status, 429);
  assert.ok(Number(capped.headers.get("Retry-After")) >= 1);
});

test("a start left unfinished is swept with its file, like the website's", async () => {
  const { q } = await import("../src/lib/db");
  const { purgeExpired } = await import("../src/lib/retention");
  const a = await desk();
  const tok = await signedIn(a);
  const s = await (await start(tok, "none", { fileName: "gone.wav", size: 1000 })).json();
  const { storage } = await import("../src/lib/storage");
  const key = await put(s.uploadId, wav());
  assert.ok(await (await storage()).head(key), "the file arrived");
  await q.run("UPDATE uploads SET created_at = ? WHERE id = ?", Date.now() - 3 * 3_600_000, s.uploadId);
  await purgeExpired({ force: true });
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE id = ?", s.uploadId), 0, "the upload row is gone");
  // Queued and deleted in the same clean-up run (storage_deletions is drained there), so the file itself is gone.
  assert.equal(await (await storage()).head(key), null, "its file is deleted");
});

test("while the virus check sleeps the upload is held, and the answer never says why", async () => {
  const { q } = await import("../src/lib/db");
  const server = http.createServer((r, res) => {
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(r.url === "/status" ? { worker: true, container: "stopped" } : { clean: true }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  process.env.SCAN_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.SCAN_SECRET = "s".repeat(40);
  try {
    const a = await desk();
    const tok = await signedIn(a);
    const file = wav();
    const s = await (await start(tok, "none", { fileName: "held.wav", size: file.length })).json();
    await put(s.uploadId, file);
    const c = await complete(tok, "none", { uploadId: s.uploadId });
    assert.equal(c.status, 202);
    const cj = await c.json();
    assert.deepEqual(cj, { track: null, status: "scanning", message: cj.message });
    assert.equal(cj.message, "Preparing… It shows in the project once it's added.");
    assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE id = ? AND held_at IS NOT NULL", s.uploadId), 1);
  } finally {
    delete process.env.SCAN_URL;
    delete process.env.SCAN_SECRET;
    server.close();
    server.closeAllConnections();
  }
});

test("hidden characters: NUL and bidi overrides are removed from every field, so the save never fails after the scan", async () => {
  const { q } = await import("../src/lib/db");
  const a = await desk();
  const tok = await signedIn(a);
  const file = wav();
  const bad = "\u0000‮⁦​﻿";
  const s = await start(tok, "none", { fileName: `so${bad}ng.wav`, size: file.length, title: `ti${bad}tle`, artist: `ar${bad}tist`, genre: `ge${bad}nre` });
  assert.equal(s.status, 200);
  const sj = await s.json();
  const meta = (await q.get<{ meta: string }>("SELECT meta FROM uploads WHERE id = ?", sj.uploadId))!.meta;
  assert.ok(!/\\u0000|\\u202e|\\u2066|\\u200b|\\ufeff/i.test(meta) && !/[\u0000‮⁦​﻿]/.test(meta), meta);
  await put(sj.uploadId, file);
  const c = await complete(tok, "none", { uploadId: sj.uploadId });
  assert.equal(c.status, 200, "saved on the first try, no failed insert after the scan");
  const t = (await q.get<{ title: string; artist: string; genre: string; original_name: string }>(
    "SELECT title, artist, genre, original_name FROM library_tracks WHERE id = ?",
    (await c.json()).track.id,
  ))!;
  assert.deepEqual([t.title, t.artist, t.genre, t.original_name], ["title", "artist", "genre", "song.wav"]);
});

test("through the routes' own logic: a member-shaped user is refused before anything else", async () => {
  const { q } = await import("../src/lib/db");
  const { appUploadStart, appUploadComplete } = await import("../src/lib/app-project-upload");
  const a = await desk();
  const b = await desk();
  const row = (await q.get<Record<string, unknown>>("SELECT * FROM users WHERE id = ?", a))!;
  const forged = { ...row, id: a, actor_id: b, role: "member" } as never;
  const r = (path: string) => req("x", path, { fileName: "a.wav", size: 1000, uploadId: "x" });
  assert.equal((await run(() => appUploadStart(forged, r("/api/v1/projects/none/uploads"), "none"))).status, 403);
  assert.equal((await run(() => appUploadComplete(forged, r("/api/v1/projects/none/uploads/complete"), "none"))).status, 403);
  assert.equal(await uploads(a), 0);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket LIKE 'app_project_upload%' AND key = ?", String(b)), 0);
});

test("retries: a finished upload answers its track even after the project is deleted; B retrying it gets the unknown answer", async () => {
  const { deleteFolder } = await import("../src/lib/library");
  const a = await desk();
  const b = await desk();
  const ta = await signedIn(a);
  const tb = await signedIn(b);
  const ep = await project(a);
  const file = wav();
  const s = await (await start(ta, String(ep), { fileName: "keep.wav", size: file.length })).json();
  await put(s.uploadId, file);
  const first = await (await complete(ta, String(ep), { uploadId: s.uploadId })).json();
  await deleteFolder({ id: a, actor_id: a }, ep);
  const again = await complete(ta, String(ep), { uploadId: s.uploadId });
  assert.equal(again.status, 200);
  assert.equal((await again.json()).track.id, first.track.id);

  const stranger = await complete(tb, "none", { uploadId: s.uploadId });
  const unknown = await complete(tb, "none", { uploadId: "y".repeat(32) });
  assert.equal(stranger.status, 410);
  assert.deepEqual(await stranger.json(), await unknown.json());
});

test("a sender's upload to this desk can't be claimed or released through the Projects route", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await desk();
  const ta = await signedIn(a);
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES ('sender-up-1', ?, 'audio/x/s.wav', '.wav', 1, ?, '5.5.5.5', ?)", a, JSON.stringify({ title: "Sent" }), now());
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES ('bad-meta-1', ?, 'audio/x/b.wav', '.wav', 1, 'not json', '5.5.5.5', ?)", a, now());
  for (const id of ["sender-up-1", "bad-meta-1"]) {
    const r = await complete(ta, "none", { uploadId: id });
    assert.equal(r.status, 410, id);
    assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE id = ? AND claimed_at IS NOT NULL", id), 0, `${id} not claimed`);
  }
});

test("analysis out of bounds is dropped: more than 400 peaks, a negative bpm", async () => {
  const { q } = await import("../src/lib/db");
  const a = await desk();
  const tok = await signedIn(a);
  const file = wav();
  const s = await (await start(tok, "none", { fileName: "an.wav", size: file.length })).json();
  await put(s.uploadId, file);
  const c = await (await complete(tok, "none", { uploadId: s.uploadId, peaks: Array.from({ length: 401 }, () => 0.5), bpm: -5 })).json();
  const t = (await q.get<{ peaks: unknown; bpm: number | null }>("SELECT peaks, bpm FROM library_tracks WHERE id = ?", c.track.id))!;
  assert.equal(t.peaks, null);
  assert.equal(t.bpm, null);
});

test("refusals cost no slot of any kind, each with its exact status", async () => {
  const { q } = await import("../src/lib/db");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { appUploadStart } = await import("../src/lib/app-project-upload");
  // Every upload limit there is: the app's two per person, and the desk's owner_upload shared with the website.
  const events = async () => q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket IN ('app_project_upload', 'app_project_upload_done', 'owner_upload')");
  const a = await desk();
  const b = await desk();
  const tok = await signedIn(a);
  const tb = await signedIn(b);
  const epA = await project(a);
  const otherA = await project(a, "Other");
  const expect = async (what: string, status: number, call: () => Promise<Response>) => {
    const n = await events();
    const r = await call();
    assert.equal(r.status, status, what);
    assert.equal(await events(), n, `${what}: no slot spent`);
  };

  await expect("no token", 401, () => start(null, "none", { fileName: "a.wav", size: 1000 }));
  const fresh = await desk();
  const unticked = (await issueAppSession(fresh, "test")).accessToken;
  await expect("Terms not ticked", 403, () => start(unticked, "none", { fileName: "a.wav", size: 1000 }));
  const row = (await q.get<Record<string, unknown>>("SELECT * FROM users WHERE id = ?", a))!;
  const member = { ...row, id: a, actor_id: b, role: "member" } as never;
  await expect("member", 403, () => run(() => appUploadStart(member, req("x", "/api/v1/projects/none/uploads", { fileName: "a.wav", size: 1000 }), "none")));
  await expect("someone else's project", 404, () => start(tb, String(epA), { fileName: "a.wav", size: 1000 }));
  await expect("a missing project", 404, () => start(tok, "999999", { fileName: "a.wav", size: 1000 }));
  await expect("junk project id", 404, () => start(tok, "1e3", { fileName: "a.wav", size: 1000 }));
  await expect("bad extension", 400, () => start(tok, "none", { fileName: "a.flac", size: 1000 }));
  await expect("type not matching the name", 400, () => start(tok, "none", { fileName: "a.wav", size: 1000, type: "audio/mpeg" }));
  await expect("size 0", 400, () => start(tok, "none", { fileName: "a.wav", size: 0 }));
  await expect("size as a string", 400, () => start(tok, "none", { fileName: "a.wav", size: "1000" }));
  await expect("size as true", 400, () => start(tok, "none", { fileName: "a.wav", size: true }));
  await expect("size as an array", 400, () => start(tok, "none", { fileName: "a.wav", size: [1000] }));
  await expect("over 250 MB", 413, () => start(tok, "none", { fileName: "a.wav", size: 251 * 1024 * 1024 }));
  await expect("empty title", 400, () => start(tok, "none", { fileName: ".wav", size: 1000 }));

  // Refused inside the website's code after the app slot was taken: both slots go back.
  await q.run("UPDATE plans SET library_limit = 0 WHERE id = 'pro'");
  await expect("Projects full", 409, () => start(tok, "none", { fileName: "full.wav", size: 1000 }));
  await q.run("UPDATE plans SET library_limit = 500 WHERE id = 'pro'");
  const c = await desk();
  const tc = await signedIn(c);
  await q.run("INSERT INTO rate_events (bucket, key, created_at) SELECT 'owner_upload', ?, ? FROM generate_series(1, 60)", String(c), Date.now());
  await expect("desk limit (owner_upload) reached", 429, () => start(tc, "none", { fileName: "c.wav", size: 1000 }));

  // A title of only separators falls back to the file name, and that one does start.
  assert.equal((await start(tok, "none", { fileName: "a.wav", size: 1000, title: "/" })).status, 200);

  // Completion refusals. Start the real upload first: the made-up rows below have meta the plan count cannot read.
  const sr = await start(tok, String(epA), { fileName: "mine.wav", size: 1000 });
  const sa = await sr.json();
  assert.equal(sr.status, 200, JSON.stringify(sa));
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES ('snd-2', ?, 'audio/x/s2.wav', '.wav', 1, ?, '5.5.5.5', ?)", a, JSON.stringify({ title: "Sent" }), Date.now());
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES ('bad-2', ?, 'audio/x/b2.wav', '.wav', 1, 'not json', '5.5.5.5', ?)", a, Date.now());
  await expect("unknown upload", 410, () => complete(tok, "none", { uploadId: "z".repeat(32) }));
  await expect("a sender's upload", 410, () => complete(tok, "none", { uploadId: "snd-2" }));
  await expect("bad meta", 410, () => complete(tok, "none", { uploadId: "bad-2" }));
  await expect("someone else's upload", 410, () => complete(tb, "none", { uploadId: sa.uploadId }));
  await expect("the wrong project", 404, () => complete(tok, String(otherA), { uploadId: sa.uploadId }));
  await expect("the file never arrived", 400, () => complete(tok, String(epA), { uploadId: sa.uploadId }));

});

test("text is cut by UTF-16 length without splitting an emoji, and every hidden character goes", async () => {
  const { cleanText, titleFor } = await import("../src/lib/app-project-upload");
  const emoji = "a" + "\u{1F600}".repeat(199);
  const cut = titleFor(emoji, "x.wav");
  assert.ok(cut.length <= 200, `length ${cut.length}`);
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(cut), "no lone high surrogate");
  assert.equal(cut.slice(0, 200), cut, "the library's own slice(0, 200) changes nothing");
  // Every kind of line break, U+0085 too, becomes a space; the hidden characters just go.
  assert.equal(cleanText("a\u0085b\u2028c\u2029d\u00ade\u2060f\ud800g\udc00h", 100), "a b c defgh");
  assert.equal(cleanText("  x  \u200b ", 100), "x");

  // And through the route: what is stored is clean and whole.
  const { q } = await import("../src/lib/db");
  const a = await desk();
  const tok = await signedIn(a);
  const s = await (await start(tok, "none", { fileName: "e.wav", size: 1000, title: emoji, artist: "x\ud800y" })).json();
  const meta = JSON.parse((await q.get<{ meta: string }>("SELECT meta FROM uploads WHERE id = ?", s.uploadId))!.meta) as { title: string; artist: string };
  assert.ok(!meta.title.includes("\ufffd"));
  assert.equal(meta.title, cut);
  assert.equal(meta.artist, "xy");
});

const bucketCounts = async (app: number, desk: number) => {
  const { q } = await import("../src/lib/db");
  const n = (bucket: string, key: number) => q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = ? AND key = ?", bucket, String(key));
  return { start: await n("app_project_upload", app), done: await n("app_project_upload_done", app), desk: await n("owner_upload", desk) };
};

test("a project deleted mid-start gives back nothing of anyone else's: another upload's desk slot stays", async () => {
  const lib = await import("../src/lib/library");
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const a = await desk();
  const tok = await signedIn(a);
  const ep = await project(a, "Going");
  const row = (await q.get<Record<string, unknown>>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, a))!;
  const web = { ...row, actor_id: a, actor_name: "N", role: "owner" } as never as Parameters<typeof lib.startLibraryUpload>[0];

  // Another upload on the same desk already holds a desk slot.
  assert.equal((await start(tok, "none", { fileName: "other.wav", size: 1000 })).status, 200);
  const held = (await q.get<{ id: number }>("SELECT id FROM rate_events WHERE bucket = 'owner_upload' AND key = ?", String(a)))!.id;
  assert.deepEqual(await bucketCounts(a, a), { start: 1, done: 0, desk: 1 });

  // The project goes between the app's check and the website's own: the website's check refuses before taking a slot.
  await q.run("DELETE FROM library_folders WHERE id = ?", ep);
  await assert.rejects(
    () => lib.startLibraryUpload(web, { fileName: "gone.wav", size: 1000, title: "Gone", artist: "", genre: "", folderId: ep }),
    (e: { status?: number }) => e.status === 404,
  );
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE id = ?", held), 1, "the other upload's desk slot stays");
  assert.deepEqual(await bucketCounts(a, a), { start: 1, done: 0, desk: 1 });

  // Both at once: a start into the gone project and a start into no project, on the same desk.
  const [gone, fine] = await Promise.all([
    lib.startLibraryUpload(web, { fileName: "g2.wav", size: 1000, title: "G2", artist: "", genre: "", folderId: ep }).then(() => 200, (e: { status?: number }) => e.status),
    start(tok, "none", { fileName: "fine.wav", size: 1000 }).then((r) => r.status),
  ]);
  assert.deepEqual([gone, fine], [404, 200]);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE id = ?", held), 1);
  assert.deepEqual(await bucketCounts(a, a), { start: 2, done: 0, desk: 2 }, "only the successful start spent slots");

  // Through the app, the gone project is "Not found" and spends nothing.
  assert.equal((await start(tok, String(ep), { fileName: "app.wav", size: 1000 })).status, 404);
  assert.deepEqual(await bucketCounts(a, a), { start: 2, done: 0, desk: 2 });

  // The real race through the app: the project passes the app's check, then goes the moment the app takes its own slot
  // (a test-only trigger), so the website's check refuses it. The other uploads' desk slots all stay.
  const race = await project(a, "Race");
  await q.run(`CREATE OR REPLACE FUNCTION test_race_drop() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN DELETE FROM library_folders WHERE id = ${Number(race)}; RETURN NEW; END $$`);
  await q.run("CREATE TRIGGER test_race AFTER INSERT ON rate_events FOR EACH ROW WHEN (NEW.bucket = 'app_project_upload') EXECUTE FUNCTION test_race_drop()");
  try {
    const raced = await start(tok, String(race), { fileName: "race.wav", size: 1000 });
    assert.equal(raced.status, 404);
    // The same race with a website start on the same desk at the same moment: its desk slot is its own and stays.
    for (let i = 0; i < 8; i++) {
      const again = await project(a, `Race ${i}`);
      await q.run(`CREATE OR REPLACE FUNCTION test_race_drop() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN DELETE FROM library_folders WHERE id = ${Number(again)}; RETURN NEW; END $$`);
      const deskBefore = (await bucketCounts(a, a)).desk;
      const [r1, made] = await Promise.all([
        start(tok, String(again), { fileName: `race${i}.wav`, size: 1000 }).then((r) => r.status),
        lib.startLibraryUpload(web, { fileName: `web${i}.wav`, size: 1000, title: `Web ${i}`, artist: "", genre: "" }),
      ]);
      assert.equal(r1, 404);
      assert.ok(made.uploadId);
      assert.equal((await bucketCounts(a, a)).desk, deskBefore + 1, `round ${i}: the website start's desk slot stays`);
    }
  } finally {
    await q.run("DROP TRIGGER IF EXISTS test_race ON rate_events");
    await q.run("DROP FUNCTION IF EXISTS test_race_drop()");
  }
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM library_folders WHERE id = ?", race), 0, "the race happened");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE id = ?", held), 1, "the other upload's desk slot stays");
  assert.deepEqual(await bucketCounts(a, a), { start: 2, done: 0, desk: 10 }, "the raced starts spent nothing and took nothing of others'");

  // Projects full: the website's code gives back the desk slot it took, and the app its own.
  await q.run("UPDATE plans SET library_limit = 0 WHERE id = 'pro'");
  assert.equal((await start(tok, "none", { fileName: "full.wav", size: 1000 })).status, 409);
  await q.run("UPDATE plans SET library_limit = 500 WHERE id = 'pro'");
  assert.deepEqual(await bucketCounts(a, a), { start: 2, done: 0, desk: 10 });
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE id = ?", held), 1);
});

test("complete: not audio (415) and a virus found (422) spend no completion slot; the completion limit says when to retry", async () => {
  const { q } = await import("../src/lib/db");
  const a = await desk();
  const tok = await signedIn(a);

  // Not audio.
  const s1 = await (await start(tok, "none", { fileName: "fake.wav", size: 16 })).json();
  await put(s1.uploadId, Buffer.from("not a wav file!!"));
  assert.equal((await complete(tok, "none", { uploadId: s1.uploadId })).status, 415);
  assert.equal((await bucketCounts(a, a)).done, 0);

  // A virus found.
  const server = http.createServer((r, res) => {
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(r.url === "/status" ? { worker: true, container: "healthy" } : { clean: false, signature: "Eicar-Test-Signature" }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  process.env.SCAN_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.SCAN_SECRET = "s".repeat(40);
  try {
    const file = wav();
    const s2 = await (await start(tok, "none", { fileName: "bad.wav", size: file.length })).json();
    await put(s2.uploadId, file);
    assert.equal((await complete(tok, "none", { uploadId: s2.uploadId })).status, 422);
    assert.equal((await bucketCounts(a, a)).done, 0);
  } finally {
    delete process.env.SCAN_URL;
    delete process.env.SCAN_SECRET;
    server.close();
    server.closeAllConnections();
  }

  // The completion limit (60 an hour per person) answers 429 with Retry-After.
  const file = wav();
  const s3 = await (await start(tok, "none", { fileName: "late.wav", size: file.length })).json();
  await put(s3.uploadId, file);
  await q.run("INSERT INTO rate_events (bucket, key, created_at) SELECT 'app_project_upload_done', ?, ? FROM generate_series(1, 60)", String(a), Date.now());
  const over = await complete(tok, "none", { uploadId: s3.uploadId });
  assert.equal(over.status, 429);
  const wait = Number(over.headers.get("Retry-After"));
  assert.ok(wait >= 1 && wait <= 3600, `Retry-After ${wait}`);
  assert.equal((await bucketCounts(a, a)).done, 60, "the refused completion took no slot");
});

test("an upload row whose meta is JSON null is the unknown answer, not a crash", async () => {
  const { q } = await import("../src/lib/db");
  const a = await desk();
  const tok = await signedIn(a);
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES ('nul-1', ?, 'library/x/n.wav', '.wav', 1, 'null', 'owner', ?)", a, Date.now());
  assert.equal((await complete(tok, "none", { uploadId: "nul-1" })).status, 410);
  assert.equal((await bucketCounts(a, a)).done, 0);
});

test("uploads at once at the shared desk limit: the refused one takes nothing, the others keep their slots", async () => {
  const lib = await import("../src/lib/library");
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const a = await desk();
  const tok = await signedIn(a);
  const row = (await q.get<Record<string, unknown>>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, a))!;
  const web = { ...row, actor_id: a, actor_name: "N", role: "owner" } as never as Parameters<typeof lib.startLibraryUpload>[0];
  // Two desk slots left this hour.
  await q.run("INSERT INTO rate_events (bucket, key, created_at) SELECT 'owner_upload', ?, ? FROM generate_series(1, ?)", String(a), Date.now(), lib.LIBRARY_UPLOADS_PER_HOUR - 2);
  const seeded = (await q.all<{ id: number }>("SELECT id FROM rate_events WHERE bucket = 'owner_upload' AND key = ?", String(a))).map((r) => r.id);

  // Three starts at once, two from the app and one from the website. The limit adds its row, then counts, so starts that
  // land together may all count each other and step back: at most two get through, and at least one is refused.
  const statuses = await Promise.all([
    start(tok, "none", { fileName: "c1.wav", size: 1000 }).then((r) => r.status),
    start(tok, "none", { fileName: "c2.wav", size: 1000 }).then((r) => r.status),
    lib.startLibraryUpload(web, { fileName: "c3.wav", size: 1000, title: "C3", artist: "", genre: "" }).then(() => 200, (e: { status?: number }) => e.status),
  ]);
  const through = statuses.filter((s) => s === 200).length;
  assert.ok(statuses.every((s) => s === 200 || s === 429), `statuses ${statuses}`);
  assert.ok(through >= 1 && through <= 2, `through ${through}`);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE receiver_id = ?", a), through, "one upload row per start that got through");

  // A refusal gave back only its own slot: every earlier slot is still there, plus one per start that got through.
  const rows = (await q.all<{ id: number }>("SELECT id FROM rate_events WHERE bucket = 'owner_upload' AND key = ?", String(a))).map((r) => r.id);
  assert.ok(seeded.every((id) => rows.includes(id)), "every earlier slot is still there");
  assert.equal(rows.length, seeded.length + through, "no slot lost, none taken from another start");
  const appStarts = await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'app_project_upload' AND key = ?", String(a));
  assert.equal(appStarts, statuses.slice(0, 2).filter((s) => s === 200).length, "the app's own slot only for an app start that got through");

  // Sequential at the limit: fill to exactly the limit, then one more is refused and the count doesn't move.
  while ((await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'owner_upload' AND key = ?", String(a))) < lib.LIBRARY_UPLOADS_PER_HOUR)
    assert.equal((await start(tok, "none", { fileName: "fill.wav", size: 1000 })).status, 200);
  const full = (await q.all<{ id: number }>("SELECT id FROM rate_events WHERE bucket = 'owner_upload' AND key = ?", String(a))).map((r) => r.id);
  assert.equal((await start(tok, "none", { fileName: "over.wav", size: 1000 })).status, 429);
  const after = (await q.all<{ id: number }>("SELECT id FROM rate_events WHERE bucket = 'owner_upload' AND key = ?", String(a))).map((r) => r.id);
  assert.deepEqual(after.sort(), full.sort(), "the refused start left every other slot as it was");
});

test("no upload address: the start saves nothing and gives back its desk slot, and the address's own error is the answer", async () => {
  const lib = await import("../src/lib/library");
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const a = await desk();
  const row = (await q.get<Record<string, unknown>>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, a))!;
  const web = { ...row, actor_id: a, actor_name: "N", role: "owner" } as never as Parameters<typeof lib.startLibraryUpload>[0];
  // One earlier start keeps its row and its slot.
  const kept = await lib.startLibraryUpload(web, { fileName: "k.wav", size: 1000, title: "Kept", artist: "", genre: "" });
  const store = await storage();
  const real = store.uploadTarget;
  const boom = new Error("storage unreachable");
  store.uploadTarget = async () => {
    throw boom;
  };
  try {
    await assert.rejects(lib.startLibraryUpload(web, { fileName: "x.wav", size: 1000, title: "X", artist: "", genre: "" }), (e: unknown) => e === boom);
  } finally {
    store.uploadTarget = real;
  }
  assert.deepEqual(await q.all("SELECT id FROM uploads WHERE receiver_id = ?", a), [{ id: kept.uploadId }], "only the earlier start's row is left");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'owner_upload' AND key = ?", String(a)), 1, "only the earlier start's slot is left");
});

test("completion slots: a finished and a held completion each spend one; no token and Terms not ticked spend none", async () => {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const a = await desk();
  const tok = await signedIn(a);

  // Refused before anything else: nothing is spent.
  const file = wav();
  const s1 = await (await start(tok, "none", { fileName: "one.wav", size: file.length })).json();
  await put(s1.uploadId, file);
  assert.equal((await complete(null, "none", { uploadId: s1.uploadId })).status, 401);
  const unticked = (await issueAppSession(await desk(), "test")).accessToken;
  assert.equal((await complete(unticked, "none", { uploadId: s1.uploadId })).status, 403);
  assert.equal((await bucketCounts(a, a)).done, 0);

  // Finished: one slot.
  assert.equal((await complete(tok, "none", { uploadId: s1.uploadId })).status, 200);
  assert.equal((await bucketCounts(a, a)).done, 1);

  // Held for the virus check: one slot.
  const server = http.createServer((r, res) => {
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(r.url === "/status" ? { worker: true, container: "stopped" } : { clean: true }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  process.env.SCAN_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.SCAN_SECRET = "s".repeat(40);
  try {
    const s2 = await (await start(tok, "none", { fileName: "two.wav", size: file.length })).json();
    await put(s2.uploadId, file);
    assert.equal((await complete(tok, "none", { uploadId: s2.uploadId })).status, 202);
    assert.equal((await bucketCounts(a, a)).done, 2);
  } finally {
    delete process.env.SCAN_URL;
    delete process.env.SCAN_SECRET;
    server.close();
    server.closeAllConnections();
  }
});

test("a project deleted mid-upload, or one that isn't this desk's: the track is saved in no project, 200 with projectGone", async () => {
  const { deleteFolder } = await import("../src/lib/library");
  const { q } = await import("../src/lib/db");
  const a = await desk();
  const b = await desk();
  const ta = await signedIn(a);
  const folderOf = async (id: number) => (await q.get<{ folder_id: number | null }>("SELECT folder_id FROM library_tracks WHERE id = ?", id))!.folder_id;

  // Deleted between start and complete: the app retries with the old project, or with "none"; both save it.
  for (const path of ["old", "none"] as const) {
    const ep = await project(a);
    const file = wav();
    const s = await (await start(ta, String(ep), { fileName: `${path}.wav`, size: file.length })).json();
    await put(s.uploadId, file);
    await deleteFolder({ id: a, actor_id: a }, ep);
    const r = await complete(ta, path === "old" ? String(ep) : "none", { uploadId: s.uploadId });
    assert.equal(r.status, 200, path);
    const j = await r.json();
    assert.equal(j.projectGone, true, path);
    assert.equal(await folderOf(j.track.id), null, `${path}: in no project`);
  }

  // An upload that names another desk's project (never possible through start; written straight in): same path, same
  // answer, never attached, and the other project is untouched.
  const theirs = await project(b, "Theirs");
  const file = wav();
  const s = await (await start(ta, "none", { fileName: "x.wav", size: file.length })).json();
  await put(s.uploadId, file);
  await q.run("UPDATE uploads SET meta = jsonb_set(meta::jsonb, '{folderId}', to_jsonb(?::int))::text WHERE id = ?", theirs, s.uploadId);
  const r = await complete(ta, String(theirs), { uploadId: s.uploadId });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(Object.keys(j).sort(), ["projectGone", "track"]);
  assert.equal(await folderOf(j.track.id), null);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM library_tracks WHERE folder_id = ?", theirs), 0, "nothing lands in their project");

  // A project still there answers as before, with no flag.
  const live = await project(a, "Live");
  const s2 = await (await start(ta, String(live), { fileName: "live.wav", size: file.length })).json();
  await put(s2.uploadId, file);
  const ok = await (await complete(ta, String(live), { uploadId: s2.uploadId })).json();
  assert.equal(ok.projectGone, undefined);
  assert.equal(Number(await folderOf(ok.track.id)), live);
});

test("a start project still there: :id naming a project that doesn't exist or another desk's live one is 404, same body, nothing saved", async () => {
  const { q } = await import("../src/lib/db");
  const a = await desk();
  const b = await desk();
  const ta = await signedIn(a);
  const mine = await project(a, "Mine");
  const theirs = await project(b, "Theirs");
  const file = wav();
  const s = await (await start(ta, String(mine), { fileName: "live.wav", size: file.length })).json();
  await put(s.uploadId, file);
  const missing = await complete(ta, "999999999", { uploadId: s.uploadId });
  const other = await complete(ta, String(theirs), { uploadId: s.uploadId });
  assert.equal(missing.status, 404);
  assert.equal(other.status, 404);
  assert.deepEqual(await other.json(), await missing.json(), "another desk's project reads as one that doesn't exist");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM library_tracks WHERE user_id = ?", a), 0, "nothing saved");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE id = ?", s.uploadId), 1, "the upload still waits for its own project");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM library_tracks WHERE folder_id = ?", theirs), 0);
});

test("no upload address and the clean-up fails too: the address's own error is still the answer", async () => {
  const lib = await import("../src/lib/library");
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const a = await desk();
  const row = (await q.get<Record<string, unknown>>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, a))!;
  const web = { ...row, actor_id: a, actor_name: "N", role: "owner" } as never as Parameters<typeof lib.startLibraryUpload>[0];
  const store = await storage();
  const realTarget = store.uploadTarget;
  const realRun = q.run;
  const boom = new Error("storage unreachable");
  store.uploadTarget = async () => {
    throw boom;
  };
  // The row's removal fails as well (the database drops at that moment).
  q.run = (async (sql: string, ...args: unknown[]) => {
    if (sql.startsWith("DELETE FROM uploads")) throw new Error("database gone");
    return realRun(sql, ...(args as []));
  }) as typeof q.run;
  try {
    await assert.rejects(lib.startLibraryUpload(web, { fileName: "x.wav", size: 1000, title: "X", artist: "", genre: "" }), (e: unknown) => e === boom);
  } finally {
    store.uploadTarget = realTarget;
    q.run = realRun;
  }
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'owner_upload' AND key = ?", String(a)), 0, "the slot still goes back");
});

test("a project deleted after the check but before the save: saved in no project, 200 with projectGone", async () => {
  const { deleteFolder } = await import("../src/lib/library");
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const a = await desk();
  const ta = await signedIn(a);
  const ep = await project(a, "Going");
  const file = wav();
  const s = await (await start(ta, String(ep), { fileName: "race.wav", size: file.length })).json();
  await put(s.uploadId, file);
  // The completion checks the project first, then reads the file: delete the project at that moment.
  const store = await storage();
  const realHead = store.head;
  store.head = async (key: string) => {
    store.head = realHead;
    await deleteFolder({ id: a, actor_id: a }, ep);
    return realHead.call(store, key);
  };
  let r: Response;
  try {
    r = await complete(ta, String(ep), { uploadId: s.uploadId });
  } finally {
    store.head = realHead;
  }
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.projectGone, true);
  assert.equal((await q.get<{ folder_id: number | null }>("SELECT folder_id FROM library_tracks WHERE id = ?", j.track.id))!.folder_id, null);
});

test("held, then the project is deleted before the batch finishes it: the batch saves it in no project, and the 202 never says projectGone", async () => {
  const { deleteFolder } = await import("../src/lib/library");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const { q } = await import("../src/lib/db");
  let awake = false;
  const server = http.createServer((r, res) => {
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(r.url === "/status" ? { worker: true, container: awake ? "healthy" : "stopped" } : { clean: true }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  process.env.SCAN_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.SCAN_SECRET = "s".repeat(40);
  try {
    const a = await desk();
    const tok = await signedIn(a);
    const ep = await project(a, "Held EP");
    const file = wav();
    const s = await (await start(tok, String(ep), { fileName: "held later.wav", size: file.length })).json();
    await put(s.uploadId, file);
    const c = await complete(tok, String(ep), { uploadId: s.uploadId });
    assert.equal(c.status, 202);
    const cj = await c.json();
    assert.deepEqual(Object.keys(cj).sort(), ["message", "status", "track"], "a held answer has no projectGone, even later");

    await deleteFolder({ id: a, actor_id: a }, ep);
    awake = true;
    // A run that can't look for the track leaves it held; the next one adds it.
    const { get } = q;
    q.get = (async (...args: unknown[]) => {
      if (/FROM library_tracks WHERE upload_ref/.test(String(args[0]))) throw new Error("Connection terminated unexpectedly");
      return (get as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    try {
      assert.ok((await scanHeldUploads()).waiting >= 1);
    } finally {
      q.get = get;
    }
    assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE id = ? AND held_at IS NOT NULL", s.uploadId), 1);
    // Earlier tests in this file leave held uploads too; the batch may deliver those as well.
    assert.ok((await scanHeldUploads()).delivered >= 1);
    const row = await q.get<{ folder_id: number | null; title: string }>("SELECT folder_id, title FROM library_tracks WHERE user_id = ?", a);
    assert.equal(row?.title, "held later");
    assert.equal(row?.folder_id, null, "saved in no project, never into the deleted one");
    assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE id = ?", s.uploadId), 0, "the upload row is finished");

    // The app's retry after the batch answers the same track, still without the flag (only a first 200 carries it).
    const again = await complete(tok, String(ep), { uploadId: s.uploadId });
    assert.equal(again.status, 200);
    assert.deepEqual(Object.keys(await again.json()), ["track"]);
  } finally {
    delete process.env.SCAN_URL;
    delete process.env.SCAN_SECRET;
    server.close();
    server.closeAllConnections();
  }
});

test("two completes of the same upload at once: one saves it, the other is told it's being saved, and a retry names the same track", async () => {
  const { q } = await import("../src/lib/db");
  const { BEING_SAVED } = await import("../src/lib/intake");
  // The overlap is forced, not hoped for: the scanner holds the first complete's scan until the second has answered.
  let scanAsked!: () => void;
  const scanning = new Promise<void>((r) => (scanAsked = r));
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  const server = http.createServer((r, res) => {
    const send = () => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(r.url === "/status" ? { worker: true, container: "healthy" } : { clean: true }));
    if (r.url === "/status") return send();
    scanAsked();
    void released.then(send);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  process.env.SCAN_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.SCAN_SECRET = "s".repeat(40);
  try {
    const a = await desk();
    const tok = await signedIn(a);
    const ep = await project(a, "Twice");
    const file = wav();
    const s = await (await start(tok, String(ep), { fileName: "twice.wav", size: file.length })).json();
    await put(s.uploadId, file);

    const first = complete(tok, String(ep), { uploadId: s.uploadId });
    await scanning; // the first has claimed the upload and is inside its scan
    const second = await complete(tok, String(ep), { uploadId: s.uploadId });
    assert.equal(second.status, 409);
    assert.deepEqual(await second.json(), { error: BEING_SAVED });

    release();
    const r1 = await first;
    assert.equal(r1.status, 200);
    const saved = await r1.json();
    assert.equal(await q.count("SELECT COUNT(*) AS n FROM library_tracks WHERE user_id = ?", a), 1, "never two tracks");
    const retry = await complete(tok, String(ep), { uploadId: s.uploadId });
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).track.id, saved.track.id, "the busy one's retry gets the same track");
  } finally {
    release();
    delete process.env.SCAN_URL;
    delete process.env.SCAN_SECRET;
    server.close();
    server.closeAllConnections();
  }
});

/** A desk with one file in storage, ready to finish. */
async function readyToFinish(name: string) {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const a = await desk();
  const tok = await signedIn(a);
  const ep = String(await project(a, name));
  const file = wav();
  const s = await (await start(tok, ep, { fileName: `${name}.wav`, size: file.length })).json();
  await put(s.uploadId, file);
  const me = (await q.get<Record<string, unknown>>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, a))! as never;
  const made = () => q.count("SELECT COUNT(*) AS n FROM library_tracks WHERE user_id = ?", a);
  return { q, a, me, tok, ep, uploadId: s.uploadId as string, made };
}
const none = { duration: null, bpm: null, peaks: null };
const dropped = () => new Error("Connection terminated unexpectedly");
const UNSURE = "We couldn't check whether your track was added. Look in Projects before you upload it again.";
/** The website's finish route, signed in as this account. */
async function onWebsite(userId: number, uploadId: string) {
  const { createSession } = await import("../src/lib/auth");
  const { POST } = await import("../src/app/api/music/upload/complete/route");
  const jar = new Map<string, string>();
  await inRequest(jar, "203.0.113.70", () => createSession(userId));
  const req = new Request("http://localhost/api/music/upload/complete", { method: "POST", body: JSON.stringify({ uploadId }) });
  return (await inRequest(jar, "203.0.113.70", () => POST(req), { dropAfter: true })).answer as Response;
}

test("the website's 'It won't be added twice' holds: after a lost answer, after a 500, and long after the upload has run out", async () => {
  const { PROJECT_SAVE_RETRY } = await import("../src/lib/library");
  // The answer is lost on its way to the page, so the page asks again.
  const one = await readyToFinish("web-lost");
  const first = await (await onWebsite(one.a, one.uploadId)).json();
  assert.deepEqual(await (await onWebsite(one.a, one.uploadId)).json(), { id: first.id });
  assert.equal(await one.made(), 1);

  // The track is saved, but the database drops before it says so and for the look afterwards: the page gets a 500.
  const two = await readyToFinish("web-500");
  const { tx, get } = two.q;
  let saved = false;
  two.q.tx = (async (fn: never) => {
    const done = await (tx as (f: never) => Promise<unknown>).call(two.q, fn);
    if (!(await two.made())) return done;
    saved = true;
    throw dropped();
  }) as never;
  two.q.get = (async (...args: unknown[]) => {
    if (saved && /FROM library_tracks WHERE upload_ref/.test(String(args[0]))) throw dropped();
    return (get as (...a: unknown[]) => unknown).apply(two.q, args);
  }) as never;
  let res: Response;
  try {
    res = await onWebsite(two.a, two.uploadId);
  } finally {
    two.q.tx = tx;
    two.q.get = get;
  }
  assert.ok(saved, "the track was saved");
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: PROJECT_SAVE_RETRY });
  // The page left open for months: the upload is long over, and its track still answers for it.
  await two.q.run("UPDATE library_tracks SET created_at = ? WHERE user_id = ?", Date.now() - 120 * 24 * 3_600_000, two.a);
  const again = await onWebsite(two.a, two.uploadId);
  assert.equal(again.status, 200);
  assert.ok((await again.json()).id);
  assert.equal(await two.made(), 1);

  // Whatever asks twice, the database itself keeps one track for one upload.
  await assert.rejects(
    two.q.run("INSERT INTO library_tracks (user_id, title, artist, genre, file_key, original_name, mime, size, upload_ref, created_at) SELECT user_id, title, artist, genre, file_key || '2', original_name, mime, size, upload_ref, created_at FROM library_tracks WHERE user_id = ?", two.a),
    /unique/i,
  );
});

test("the save went through but its answer was lost: the same ask still gets the track", async () => {
  const { q, tok, ep, uploadId, made } = await readyToFinish("lost");
  const { tx } = q;
  let lost = false;
  q.tx = (async (fn: never) => {
    const done = await (tx as (f: never) => Promise<unknown>).call(q, fn);
    if (!lost && (await made())) {
      lost = true;
      throw dropped();
    }
    return done;
  }) as never;
  let res: Response;
  try {
    res = await complete(tok, ep, { uploadId });
  } finally {
    q.tx = tx;
  }
  assert.ok(lost, "the answer really was lost");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).track.title, "lost");
  assert.equal(await made(), 1);
});

test("an ask that another one overtakes gets the track, not 'expired'", async () => {
  const { completeLibraryUpload } = await import("../src/lib/library");
  // Just before the app's own look at the upload, then just before the claim.
  for (const at of [/^SELECT meta FROM uploads/, /^UPDATE uploads SET claimed_at/]) {
    const { q, me, tok, ep, uploadId, made } = await readyToFinish("overtaken");
    const { get } = q;
    let other: { id: number } | null = null;
    q.get = (async (...args: unknown[]) => {
      if (!other && at.test(String(args[0]).trim())) {
        q.get = get;
        other = await completeLibraryUpload(me, uploadId, none);
      }
      return (get as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    let res: Response;
    try {
      res = await complete(tok, ep, { uploadId });
    } finally {
      q.get = get;
    }
    assert.ok(other, `${at} was reached`);
    assert.equal(res.status, 200, String(at));
    assert.equal((await res.json()).track.id, Number((other as { id: number }).id));
    assert.equal(await made(), 1);
  }
});

test("when the track can't be looked for either, nothing is refused: the file stays and a retry adds it", async () => {
  const { completeLibraryUpload, PROJECT_SAVE_RETRY } = await import("../src/lib/library");
  const { SaveUnknown } = await import("../src/lib/intake");
  const { q, a, me, tok, ep, uploadId, made } = await readyToFinish("unsure");
  const { get } = q;
  q.get = (async (...args: unknown[]) => {
    if (/FROM library_tracks WHERE upload_ref/.test(String(args[0]))) throw dropped();
    return (get as (...a: unknown[]) => unknown).apply(q, args);
  }) as never;
  try {
    await assert.rejects(completeLibraryUpload(me, uploadId, none), (e: Error) => e instanceof SaveUnknown && /terminated/.test(String(e.cause)));
    const res = await onWebsite(a, uploadId);
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: PROJECT_SAVE_RETRY });
  } finally {
    q.get = get;
  }
  assert.equal(await made(), 0);
  assert.equal((await complete(tok, ep, { uploadId })).status, 200);
  assert.equal(await made(), 1);
});

test("the app: a 500 never says nothing was added when the track may be saved, and a retry names it", async () => {
  // The app's own looks before the save fail; then the look after a failed save; then the saved track can't be read back.
  for (const [sql, from, added] of [[/FROM library_tracks WHERE upload_ref/, 1, 0], [/^SELECT meta FROM uploads/, 1, 0], [/FROM library_tracks WHERE upload_ref/, 2, 0], [/^SELECT id, title, duration FROM library_tracks/, 1, 1]] as const) {
    const { q, tok, ep, uploadId, made } = await readyToFinish("answer");
    const { get } = q;
    let asked = 0;
    q.get = (async (...args: unknown[]) => {
      if (sql.test(String(args[0])) && ++asked >= from) throw dropped();
      return (get as (...a: unknown[]) => unknown).apply(q, args);
    }) as never;
    let res: Response;
    try {
      res = await complete(tok, ep, { uploadId });
    } finally {
      q.get = get;
    }
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: UNSURE });
    assert.equal(await made(), added);
    assert.equal((await (await complete(tok, ep, { uploadId })).json()).track.title, "answer");
    assert.equal(await made(), 1);
  }
});

test("an id that isn't a real upload id is the usual 410 on both routes, never a failure", async () => {
  const { a, tok, ep, uploadId, made } = await readyToFinish("oddid");
  const { createSession } = await import("../src/lib/auth");
  const { POST } = await import("../src/app/api/music/upload/complete/route");
  const jar = new Map<string, string>();
  await inRequest(jar, "203.0.113.70", () => createSession(a));
  for (const odd of ["a\u0000b", "x".repeat(5000), { toString: 1 }, { toString: 1, valueOf: 1 }, [[uploadId]], 7, null]) {
    assert.equal((await complete(tok, ep, { uploadId: odd })).status, 410, `app ${JSON.stringify(odd).slice(0, 40)}`);
    const req = new Request("http://localhost/api/music/upload/complete", { method: "POST", body: JSON.stringify({ uploadId: odd }) });
    const res = (await inRequest(jar, "203.0.113.70", () => POST(req), { dropAfter: true })).answer as Response;
    assert.equal(res.status, 410, `website ${JSON.stringify(odd).slice(0, 40)}`);
  }
  assert.equal(await made(), 0);
  assert.equal((await complete(tok, ep, { uploadId })).status, 200, "the real one still finishes");
});

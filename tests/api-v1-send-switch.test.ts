import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app follows the website's "Send music between desks" switch (board #231): with it off, the app can't start or
// finish a send from an account, whatever link it names, and an upload started while it was on can't be finished after.
process.env.DATA_DIR = testDataDir("ft-api-v1-send-switch-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

const OFF = "Sending from FloorTest is off for now.";

async function user(n: number) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `send${n}@example.test`, `Send ${n}`, `senddesk${n}`, t, t,
  ))!.id);
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", id, t))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, id);
  return id;
}

const req = (token: string, route: string, body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.52", fn)).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", { tick: true, hash: state.hash })));
  return accessToken;
}

async function setSendMusic(on: boolean, accounts: number[] | null = null) {
  const { q } = await import("../src/lib/db");
  const rule = accounts ? JSON.stringify({ accounts, types: [], plans: [], countries: [], percent: 100 }) : null;
  await q.run(
    "INSERT INTO switches (key, on_, rule, updated_at) VALUES ('send_music', ?, ?, ?) ON CONFLICT (key) DO UPDATE SET on_ = excluded.on_, rule = excluded.rule",
    on ? 1 : 0, rule, Date.now(),
  );
}

const sendBody = (to: string) => ({
  to, title: "Switch test", artist: "Artist", genre: "House", mix_status: "mastered", release_status: "unsigned", ai_use: "none",
  fileName: "t.wav", size: 16044,
});

const routes = async () => ({
  me: await import("../src/app/api/v1/me/route"),
  sends: await import("../src/app/api/v1/sends/route"),
  complete: await import("../src/app/api/v1/sends/complete/route"),
});

test("switch off: /me says no, and both send steps refuse with one answer for any link, starting nothing", async () => {
  const { q } = await import("../src/lib/db");
  const { me, sends, complete } = await routes();
  const a = await user(1);
  await user(2);
  const token = await signedIn(a);
  await setSendMusic(false);

  const meRes = await run(async () => me.GET(req(token, "/api/v1/me")));
  assert.equal(meRes.status, 200);
  assert.equal((await meRes.json()).sendMusic, false);

  const uploadsBefore = await q.count("SELECT COUNT(*) AS n FROM uploads");
  const answers: string[] = [];
  for (const to of ["senddesk2", "nobody-has-this"]) {
    const start = await run(async () => sends.POST(req(token, "/api/v1/sends", sendBody(to))));
    assert.equal(start.status, 403, `start to ${to}`);
    answers.push(JSON.stringify(await start.json()));
    const done = await run(async () => complete.POST(req(token, "/api/v1/sends/complete", { to, uploadId: "anything" })));
    assert.equal(done.status, 403, `complete to ${to}`);
    answers.push(JSON.stringify(await done.json()));
  }
  const history = await run(async () => sends.GET(req(token, "/api/v1/sends")));
  assert.equal(history.status, 403, "past sends close with the rest, as on the website");
  answers.push(JSON.stringify(await history.json()));
  assert.equal(new Set(answers).size, 1, "the same answer whether the link exists or not");
  assert.match(answers[0], new RegExp(OFF));
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads"), uploadsBefore, "no upload row");
});

test("switch on for one account only: that account goes on to the usual checks, another is still refused", async () => {
  const { me, sends } = await routes();
  const a = await user(3);
  const b = await user(4);
  await user(5);
  const ta = await signedIn(a);
  const tb = await signedIn(b);
  await setSendMusic(true, [a]);

  assert.equal((await (await run(async () => me.GET(req(ta, "/api/v1/me")))).json()).sendMusic, true);
  assert.equal((await (await run(async () => me.GET(req(tb, "/api/v1/me")))).json()).sendMusic, false);

  const aStart = await run(async () => sends.POST(req(ta, "/api/v1/sends", sendBody("nobody-has-this"))));
  assert.equal(aStart.status, 404, "past the switch, the usual unknown-link answer");
  assert.equal((await run(async () => sends.GET(req(ta, "/api/v1/sends")))).status, 200, "past sends open for A");
  assert.equal((await run(async () => sends.GET(req(tb, "/api/v1/sends")))).status, 403, "and closed for B");
  const bStart = await run(async () => sends.POST(req(tb, "/api/v1/sends", sendBody("senddesk5"))));
  assert.equal(bStart.status, 403);
  assert.match(JSON.stringify(await bStart.json()), new RegExp(OFF));
});

test("signed out still gets 401 before the switch is read", async () => {
  const { sends, complete } = await routes();
  await setSendMusic(false);
  const noAuth = (route: string) => new Request(`http://localhost${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal((await run(async () => sends.POST(noAuth("/api/v1/sends")))).status, 401);
  assert.equal((await run(async () => complete.POST(noAuth("/api/v1/sends/complete")))).status, 401);
});

test("an upload started while the switch was on can't be finished after it goes off", async () => {
  const { q } = await import("../src/lib/db");
  const { sends, complete } = await routes();
  const a = await user(6);
  await user(7);
  const token = await signedIn(a);
  await setSendMusic(true);

  const start = await run(async () => sends.POST(req(token, "/api/v1/sends", sendBody("senddesk7"))));
  assert.equal(start.status, 200, "started while on");
  const { uploadId } = await start.json();
  assert.ok(uploadId);

  await setSendMusic(false);
  const done = await run(async () => complete.POST(req(token, "/api/v1/sends/complete", { to: "senddesk7", uploadId })));
  assert.equal(done.status, 403);
  assert.match(JSON.stringify(await done.json()), new RegExp(OFF));
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE title = 'Switch test'"), 0, "no track arrived");

  // The refused upload never became a track, so nothing serves its file; the usual clean-up of abandoned uploads
  // deletes the stored file once the upload is past its time.
  const row = await q.get<{ file_key: string; claimed_at: number | null }>("SELECT file_key, claimed_at FROM uploads WHERE id = ?", uploadId);
  assert.ok(row, "the upload is still waiting, unclaimed");
  assert.equal(row.claimed_at, null);
  const { storage } = await import("../src/lib/storage");
  const store = await storage();
  await store.put(row.file_key, new Uint8Array(16044), "audio/wav"); // what the app's PUT would have stored
  assert.ok(await store.head(row.file_key));
  const { purgeExpired } = await import("../src/lib/retention");
  const { UPLOAD_TTL } = await import("../src/lib/intake");
  await q.run("UPDATE uploads SET created_at = ? WHERE id = ?", Date.now() - UPLOAD_TTL - 60_000, uploadId);
  await purgeExpired({ force: true });
  assert.equal(await q.get("SELECT 1 FROM uploads WHERE id = ?", uploadId), undefined, "the abandoned upload is cleared");
  assert.equal(await store.head(row.file_key), null, "the stored file is gone");
});

test("a repeat ask gets the same receipt, and never 'nothing was sent' while the track can't be looked for", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { sends, complete } = await routes();
  const a = await user(8);
  await user(9);
  const token = await signedIn(a);
  await setSendMusic(true);
  const { uploadId } = await (await run(async () => sends.POST(req(token, "/api/v1/sends", sendBody("senddesk9"))))).json();
  const { file_key } = (await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", uploadId))!;
  // A real 16-bit mono WAV of the size sendBody names.
  const wav = Buffer.alloc(16044);
  wav.write("RIFF", 0); wav.writeUInt32LE(16036, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(16000, 40);
  await (await storage()).put(file_key, new Uint8Array(wav), "audio/wav");
  const ask = () => run(async () => complete.POST(req(token, "/api/v1/sends/complete", { to: "senddesk9", uploadId })));
  const first = await ask();
  assert.equal(first.status, 200);
  const receipt = await first.json();

  const { get } = q;
  let failures = 0;
  q.get = (async (...args: never[]) => {
    if (failures > 0 && /FROM tracks WHERE upload_ref/.test(args[0])) {
      failures--;
      throw new Error("Connection terminated unexpectedly");
    }
    return (get as (...x: never[]) => unknown).apply(q, args);
  }) as never;
  try {
    failures = 1;
    const again = await ask();
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), receipt, "the same receipt");
    failures = 2;
    const unsure = await ask();
    assert.equal(unsure.status, 500);
    assert.deepEqual(await unsure.json(), { error: "We couldn't check whether your track arrived. Look for its Delivered email before you send it again." });
  } finally {
    q.get = get;
  }
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE title = 'Switch test'"), 1, "one track");
});

test("every route that changes a send checks the switch before it reads the body", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const root = path.resolve("src/app/api/v1");
  const files = fs.readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f) => /^sends(\/|$)/.test(f.split(path.sep).join("/")) && f.endsWith("route.ts"))
    .map((f) => path.join(root, f));
  assert.ok(files.length >= 2, "found the send routes");
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(/export async function (POST|PUT|PATCH|DELETE|GET)\(req: Request\) \{([\s\S]*?)\n\}/g)) {
      const [, verb, fnBody] = m;
      const gate = fnBody.indexOf("canSendMusic(u)");
      assert.ok(gate > fnBody.indexOf("unauthorized()"), `${verb} in ${file} checks the switch after sign-in`);
      const read = fnBody.indexOf("body(req)");
      if (read >= 0) assert.ok(gate < read, `${verb} in ${file} checks the switch before reading the body`);
    }
  }
});

test("the app and the website use one rule for sending", async () => {
  const fs = await import("node:fs");
  const read = (f: string) => fs.readFileSync(f, "utf8");
  assert.match(read("src/lib/app-send.ts"), /u\.role !== "member" && \(await switchOn\("send_music", u\)\)/);
  assert.match(read("src/app/dashboard/layout.tsx"), /user\.role !== "member" \? switchOn\("send_music", user\)/);
  assert.match(read("src/app/dashboard/account/page.tsx"), /user\.role !== "member" && \(await switchOn\("send_music", user\)\)/);
  assert.match(read("src/app/dashboard/send/page.tsx"), /switchOn\("send_music", user\)/);
});

test("finishing a send with an id that isn't text is the usual 410, never a failure", async () => {
  const { q } = await import("../src/lib/db");
  const { complete } = await routes();
  const token = await signedIn(await user(41));
  await user(42);
  await setSendMusic(true);
  for (const uploadId of [{ toString: 1 }, { toString: 1, valueOf: 1 }, [["x"]], [[{ toString: 1 }]], 7, null]) {
    const res = await run(async () => complete.POST(req(token, "/api/v1/sends/complete", { to: "senddesk42", uploadId })));
    assert.equal(res.status, 410, JSON.stringify(uploadId));
  }
  assert.equal(await q.get("SELECT 1 FROM incidents WHERE kind = 'upload_failed' AND message LIKE '%@senddesk42%'"), undefined);
});

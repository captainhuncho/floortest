import { test } from "node:test";
import assert from "node:assert/strict";
import { agreeTerms } from "./agree-terms";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The Review Queue's small windows (board #663): one track's comments, and its stems by name and size. Same desk and
// team checks as the review page; another desk, a removed teammate, a signed-out visitor and a bad id get nothing.
process.env.DATA_DIR = testDataDir("ft-track-windows-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

const IP = "203.0.113.88";
const T = Date.now();
type Jar = Map<string, string>;
const db = async () => (await import("../src/lib/db")).q;
const windows = () => import("../src/app/dashboard/actions/track-windows");

let n = 0;
async function person(plan = "team") {
  const q = await db();
  const k = ++n;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, ?, 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `window${k}@example.test`, `Person ${k}`, `windowacct${k}`, plan, T, T, T,
  ))!.id);
  await agreeTerms(id);
  const jar: Jar = new Map();
  const { createSession } = await import("../src/lib/auth");
  await inRequest(jar, IP, () => createSession(id));
  return { id, jar, name: `Person ${k}` };
}

async function track(desk: number) {
  const q = await db();
  const k = ++n;
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'Sam', ?) RETURNING id", desk, `sender${k}@example.test`, T))!.id;
  const id = (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?,?,'T','A',?,?,'t.wav','audio/wav',1,?) RETURNING id",
    desk, sender, `tok-window-${k}`, `audio/window-${k}.wav`, T,
  ))!.id;
  for (const [name, size] of [["kick.wav", 20], ["bass.wav", 10]] as const)
    await q.run("INSERT INTO stems (track_id, file_key, name, mime, size, created_at) VALUES (?,?,?,'audio/wav',?,?)", id, `stems/secret-key-${k}-${name}`, name, size, T);
  return id;
}

async function switches(stems: boolean) {
  const q = await db();
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", T);
  await q.run("INSERT INTO feature_switches (feature, plans, users, updated_at) VALUES ('stems', ?, '[]', ?) ON CONFLICT (feature) DO UPDATE SET plans = excluded.plans", stems ? '["team"]' : "[]", T);
}

async function teamDesk() {
  await switches(true);
  const q = await db();
  const [owner, member] = [await person(), await person("free")];
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", owner.id, member.id, T);
  const { setDesk } = await import("../src/lib/auth");
  await inRequest(member.jar, IP, () => setDesk(owner.id));
  const t = await track(owner.id);
  for (const [who, body, at] of [[owner.id, "Second", T + 2], [member.id, "First", T + 1]] as const)
    await q.run("INSERT INTO track_comments (track_id, user_id, body, created_at) VALUES (?,?,?,?)", t, who, body, at);
  return { owner, member, t };
}

// Reading as a signed-in person also notes when they were last seen, after the answer: dropped here.
const comments = async (jar: Jar, id: unknown) => (await inRequest(jar, IP, async () => (await windows()).trackComments(id as number), { dropAfter: true })).answer;
const stems = async (jar: Jar, id: unknown) => (await inRequest(jar, IP, async () => (await windows()).trackStems(id as number), { dropAfter: true })).answer;
const STEMS = [{ name: "bass.wav", size: 10 }, { name: "kick.wav", size: 20 }];

test("the owner and a Member read a track's comments and stems, with only the fields the windows show", async () => {
  const { owner, member, t } = await teamDesk();
  const seen = (await comments(member.jar, t)) as Record<string, unknown>[];
  assert.deepEqual(seen.map(({ id, ...c }) => (assert.ok(Number(id)), c)), [
    { body: "First", author: member.name, createdAt: T + 1, canDelete: true },
    { body: "Second", author: owner.name, createdAt: T + 2, canDelete: false },
  ]);
  assert.deepEqual(((await comments(owner.jar, t)) as { canDelete: boolean }[]).map((c) => c.canDelete), [true, true]);
  assert.deepEqual(await stems(owner.jar, t), STEMS);
  assert.deepEqual(await stems(member.jar, t), STEMS);
});

test("a track with 201 comments shows the newest 200, oldest first", async () => {
  const { owner, t } = await teamDesk();
  const q = await db();
  // Two are there already; all of these share one time, so their ids set the order.
  for (let i = 1; i <= 199; i++) await q.run("INSERT INTO track_comments (track_id, user_id, body, created_at) VALUES (?,?,?,?)", t, owner.id, `More ${i}`, T + 3);
  const seen = ((await comments(owner.jar, t)) as { body: string }[]).map((c) => c.body);
  assert.deepEqual(seen, ["Second", ...Array.from({ length: 199 }, (_, i) => `More ${i + 1}`)]);
});

test("another desk, a removed teammate, a signed-out visitor, a removed track and a bad id get nothing", async () => {
  const { owner, member, t } = await teamDesk();
  const other = await teamDesk();
  for (const read of [comments, stems]) {
    assert.equal(await read(other.owner.jar, t), null, "another desk's owner");
    assert.equal(await read(other.member.jar, t), null, "another desk's member");
    assert.equal((await read(new Map(), t)) ?? null, null, "signed out");
    for (const bad of [0, -1, 1.5, NaN, 99999999, "1e3", "01", null, { id: t }, [t, t]]) assert.equal(await read(owner.jar, bad), null, String(bad));
  }
  const q = await db();
  await q.run("DELETE FROM account_members WHERE account_id = ? AND user_id = ?", owner.id, member.id);
  for (const read of [comments, stems]) assert.equal((await read(member.jar, t)) ?? null, null, "off the team");
  await q.run("UPDATE tracks SET deleted_at = ? WHERE id = ?", T, other.t);
  for (const read of [comments, stems]) assert.equal(await read(other.owner.jar, other.t), null, "a removed track");
});

test("nothing where the review page shows nothing: no team, stems off, a copy from Projects", async () => {
  await switches(true);
  const q = await db();
  const solo = await person();
  const t = await track(solo.id);
  assert.equal(await comments(solo.jar, t), null, "no team, no comments");
  assert.deepEqual(await stems(solo.jar, t), STEMS);
  await switches(false);
  assert.equal(await stems(solo.jar, t), null, "stems off");
  await switches(true);
  const source = (await q.get<{ id: number }>(
    "INSERT INTO library_tracks (user_id, title, artist, genre, file_key, original_name, mime, size, created_at) VALUES (?, 'P', 'A', '', 'audio/window-p.wav', 'p.wav', 'audio/wav', 1, ?) RETURNING id", solo.id, T,
  ))!.id;
  await q.run("UPDATE tracks SET project_track_id = ? WHERE id = ?", source, t);
  assert.equal(await stems(solo.jar, t), null, "a copy from Projects");
});

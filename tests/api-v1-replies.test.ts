import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Waiting replies in the app (board #505, spec v2 §3): the approver lists, sends as written or turns down; a Member
// sees only their own; nobody decides their own reply; a removed teammate gets 409 deskGone and shows as "Former
// teammate"; quick replies are the desk's saved ones; a collection track says when a reply waits.
process.env.DATA_DIR = testDataDir("ft-api-v1-replies-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function account(plan = "free") {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, ?, 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `rp${n}@example.test`, `Person ${n}`, `rpacct${n}`, plan, t, t, t,
  ))!.id);
}

async function teamsOn() {
  const { q, now } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
}

async function join(team: number, person: number, role: "member" | "admin" = "member") {
  const { q, now } = await import("../src/lib/db");
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", team, person, role, now() + ++serial);
}

async function senderAndTrack(desk: number, title: string) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'Sam Sender', ?) RETURNING id", desk, `s${desk}-${Math.random()}@send.io`, t))!.id;
  const c = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Callout', ?) RETURNING id", desk, t))!.id;
  const track = (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key, collection_id) VALUES (?, ?, ?, ?, 'A', 't.wav', 'audio/wav', 1, ?, ?, ?) RETURNING id",
    desk, sender, `tok-${desk}-${Math.random()}`, title, t, `audio/${desk}-${Math.random()}.wav`, c,
  ))!.id;
  return { sender, track, c };
}

const req = (token: string, route: string, { desk, body }: { desk?: number; body?: unknown } = {}) =>
  new Request(`http://localhost${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, ...(desk !== undefined ? { "x-floortest-desk": String(desk) } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.72", fn, { dropAfter: true })).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", { body: { tick: true, hash: state.hash } })));
  return accessToken;
}

const routes = async () => ({
  list: await import("../src/app/api/v1/replies/route"),
  quick: await import("../src/app/api/v1/replies/quick/route"),
  send: await import("../src/app/api/v1/replies/[id]/send/route"),
  down: await import("../src/app/api/v1/replies/[id]/turn-down/route"),
  reply: await import("../src/app/api/v1/tracks/[id]/reply/route"),
  coll: await import("../src/app/api/v1/collections/[id]/route"),
});
const params = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) });

/** A team desk with approval on: owner, the approver (a Member), and two Members who write replies. */
async function approvalDesk() {
  await teamsOn();
  const { setReplyApproval } = await import("../src/lib/account-members");
  const owner = await account("team");
  const approver = await account();
  const writer = await account();
  const other = await account();
  for (const p of [approver, writer, other]) await join(owner, p);
  const { now } = await import("../src/lib/db");
  await setReplyApproval({ id: owner, role: "owner", totp_enabled_at: now() }, true, approver);
  const st = await senderAndTrack(owner, "Late Night Tool");
  return { owner, approver, writer, other, ...st };
}

async function hold(r: Awaited<ReturnType<typeof routes>>, token: string, desk: number, track: number, text: string) {
  const res = await run(async () => r.reply.POST(req(token, `/api/v1/tracks/${track}/reply`, { desk, body: { body: text } }), params(track) as never));
  const b = await res.json();
  assert.equal(b.status, "held", JSON.stringify(b));
}

test("an approver lists every waiting reply; a Member sees only their own, by name and without emails", async () => {
  const r = await routes();
  const d = await approvalDesk();
  const [tw, to, ta] = [await signedIn(d.writer), await signedIn(d.other), await signedIn(d.approver)];
  await hold(r, tw, d.owner, d.track, "Love it, send stems");
  await hold(r, to, d.owner, d.track, "Not for us this time");

  const asApprover = await (await run(async () => r.list.GET(req(ta, "/api/v1/replies", { desk: d.owner })))).json();
  assert.equal(asApprover.canApprove, true);
  assert.equal(asApprover.waiting.length, 2);
  assert.deepEqual(Object.keys(asApprover.waiting[0]).sort(), ["author", "body", "createdAt", "id", "mine", "sender", "title", "trackId"]);
  assert.ok(!JSON.stringify(asApprover).includes("@"), "no email anywhere");
  assert.equal(asApprover.waiting[0].sender, "Sam Sender");

  const asWriter = await (await run(async () => r.list.GET(req(tw, "/api/v1/replies", { desk: d.owner })))).json();
  assert.equal(asWriter.canApprove, false);
  assert.equal(asWriter.waiting.length, 1);
  assert.equal(asWriter.waiting[0].body, "Love it, send stems");
  assert.equal(asWriter.waiting[0].mine, true);

  // The collection read marks the track: any waiting reply for the approver, the person's own for a Member.
  const coll = async (token: string) =>
    (await (await run(async () => r.coll.GET(req(token, `/api/v1/collections/${d.c}`, { desk: d.owner }), params(d.c) as never))).json()).tracks[0];
  assert.equal((await coll(ta)).replyWaiting, true);
  assert.equal((await coll(tw)).replyWaiting, true);
});

test("Send it emails the reply as written; Turn it down shows the author who decided", async () => {
  const r = await routes();
  const { q } = await import("../src/lib/db");
  const d = await approvalDesk();
  const [tw, ta] = [await signedIn(d.writer), await signedIn(d.approver)];
  const words = "Exactly these words\nStems: https://stems.example.com/a?b=1 or drop.example.com";
  await hold(r, tw, d.owner, d.track, words);
  await hold(r, tw, d.owner, d.track, "Second thought");
  const list = (await (await run(async () => r.list.GET(req(ta, "/api/v1/replies", { desk: d.owner })))).json()).waiting;
  const [first, second] = list;

  // The app sends no edited body: anything extra in the request is ignored.
  const sent = await run(async () => r.send.POST(req(ta, `/api/v1/replies/${first.id}/send`, { desk: d.owner, body: { body: "edited" } }), params(first.id) as never));
  assert.equal(sent.status, 200);
  assert.deepEqual(await sent.json(), { status: "sent", message: "Reply emailed to Sam Sender." });
  const mail = await q.get<{ body: string }>("SELECT body FROM outbox WHERE user_id = ? ORDER BY id DESC LIMIT 1", d.owner);
  // Quoted, and an address in it stays as typed (owner, 19 Dec): text in the designed email, not a link.
  assert.ok(mail!.body.startsWith("> Exactly these words\n> Stems: https://stems.example.com/a?b=1 or drop.example.com\n\n"), mail!.body);
  const html = (await import("../src/lib/email-html")).emailHtml("Reply", mail!.body, { optional: false, reserved: false });
  assert.ok(html.includes("https://stems.example.com/a?b=1"));
  assert.doesNotMatch(html, /href="[^"]*(stems|drop)\.example\.com/);
  assert.ok(!mail!.body.includes("edited"));
  assert.ok((await q.get<{ r: number | null }>("SELECT replied_at AS r FROM tracks WHERE id = ?", d.track))!.r, "track marked replied");

  const again = await run(async () => r.send.POST(req(ta, `/api/v1/replies/${first.id}/send`, { desk: d.owner, body: {} }), params(first.id) as never));
  assert.equal(again.status, 404, "only once");

  const down = await run(async () => r.down.POST(req(ta, `/api/v1/replies/${second.id}/turn-down`, { desk: d.owner, body: {} }), params(second.id) as never));
  assert.equal((await down.json()).status, "rejected");
  const mine = await (await run(async () => r.list.GET(req(tw, "/api/v1/replies", { desk: d.owner })))).json();
  assert.equal(mine.waiting.length, 0);
  const statuses = mine.recent.map((x: { status: string; decidedBy: string }) => `${x.status}:${x.decidedBy}`).sort();
  const approverName = (await q.get<{ name: string }>("SELECT name FROM users WHERE id = ?", d.approver))!.name;
  assert.deepEqual(statuses, [`rejected:${approverName}`, `sent:${approverName}`]);
});

test("a Member who isn't the approver can't decide; nobody decides their own reply", async () => {
  const r = await routes();
  const { q } = await import("../src/lib/db");
  const d = await approvalDesk();
  const [tw, to, ta] = [await signedIn(d.writer), await signedIn(d.other), await signedIn(d.approver)];
  await hold(r, tw, d.owner, d.track, "Mine to withdraw");
  const id = (await q.get<{ id: number }>("SELECT id FROM held_replies WHERE account_id = ? ORDER BY id DESC LIMIT 1", d.owner))!.id;

  const byOther = await run(async () => r.send.POST(req(to, `/api/v1/replies/${id}/send`, { desk: d.owner, body: {} }), params(id) as never));
  assert.equal(byOther.status, 403);
  const byWriter = await run(async () => r.send.POST(req(tw, `/api/v1/replies/${id}/send`, { desk: d.owner, body: {} }), params(id) as never));
  assert.equal(byWriter.status, 403);

  // The writer becomes the approver: still can't send their own reply.
  const { setReplyApproval } = await import("../src/lib/account-members");
  await setReplyApproval({ id: d.owner, role: "owner", totp_enabled_at: Date.now() }, true, d.writer);
  const own = await run(async () => r.send.POST(req(tw, `/api/v1/replies/${id}/send`, { desk: d.owner, body: {} }), params(id) as never));
  assert.equal(own.status, 404);
  assert.equal((await q.get<{ s: string }>("SELECT status AS s FROM held_replies WHERE id = ?", id))!.s, "waiting");
  void ta;
});

test("a blocked sender is refused and the reply keeps waiting; bad ids are not found", async () => {
  const r = await routes();
  const { q, now } = await import("../src/lib/db");
  const d = await approvalDesk();
  const [tw, ta] = [await signedIn(d.writer), await signedIn(d.approver)];
  await hold(r, tw, d.owner, d.track, "Before the block");
  const id = (await q.get<{ id: number }>("SELECT id FROM held_replies WHERE account_id = ? ORDER BY id DESC LIMIT 1", d.owner))!.id;
  await q.run("UPDATE senders SET blocked_at = ? WHERE id = ?", now(), d.sender);
  const res = await (await run(async () => r.send.POST(req(ta, `/api/v1/replies/${id}/send`, { desk: d.owner, body: {} }), params(id) as never))).json();
  assert.deepEqual(res, { status: "refused", message: "Not sent: you blocked Sam Sender." });
  assert.equal((await q.get<{ s: string }>("SELECT status AS s FROM held_replies WHERE id = ?", id))!.s, "waiting");
  for (const bad of ["0", "01", "1e3", "abc", "9999999999999"]) {
    const x = await run(async () => r.send.POST(req(ta, `/api/v1/replies/${bad}/send`, { desk: d.owner, body: {} }), params(bad) as never));
    assert.equal(x.status, 404, bad);
  }
});

test("another desk's waiting reply is not found", async () => {
  const r = await routes();
  const { q } = await import("../src/lib/db");
  const a = await approvalDesk();
  const b = await approvalDesk();
  await hold(r, await signedIn(a.writer), a.owner, a.track, "Desk A only");
  const id = (await q.get<{ id: number }>("SELECT id FROM held_replies WHERE account_id = ? ORDER BY id DESC LIMIT 1", a.owner))!.id;
  const tb = await signedIn(b.approver);
  const res = await run(async () => r.send.POST(req(tb, `/api/v1/replies/${id}/send`, { desk: b.owner, body: {} }), params(id) as never));
  assert.equal(res.status, 404);
  const list = await (await run(async () => r.list.GET(req(tb, "/api/v1/replies", { desk: b.owner })))).json();
  assert.equal(list.waiting.length, 0);
});

test("a removed teammate gets 409 deskGone; their waiting reply shows as Former teammate", async () => {
  const r = await routes();
  const { q } = await import("../src/lib/db");
  const d = await approvalDesk();
  const [tw, ta] = [await signedIn(d.writer), await signedIn(d.approver)];
  await hold(r, tw, d.owner, d.track, "Sent before I left");
  await q.run("DELETE FROM account_members WHERE account_id = ? AND user_id = ?", d.owner, d.writer);

  for (const call of [
    () => r.list.GET(req(tw, "/api/v1/replies", { desk: d.owner })),
    () => r.quick.GET(req(tw, "/api/v1/replies/quick", { desk: d.owner })),
  ]) {
    const res = await run(call);
    assert.equal(res.status, 409);
    assert.equal((await res.json()).deskGone, true);
  }
  const list = await (await run(async () => r.list.GET(req(ta, "/api/v1/replies", { desk: d.owner })))).json();
  assert.equal(list.waiting[0].author, "Former teammate");
  const writerName = (await q.get<{ name: string }>("SELECT name FROM users WHERE id = ?", d.writer))!.name;
  assert.ok(!JSON.stringify(list).includes(writerName), "no name for someone who left");
});

test("quick replies are the desk's saved ones, at most 10, bad data reads as none", async () => {
  const r = await routes();
  const { q } = await import("../src/lib/db");
  const d = await approvalDesk();
  const tw = await signedIn(d.writer);
  const read = async () => (await (await run(async () => r.quick.GET(req(tw, "/api/v1/replies/quick", { desk: d.owner })))).json()).quickReplies;
  assert.deepEqual(await read(), []);
  await q.run("UPDATE users SET reply_templates = ? WHERE id = ?", JSON.stringify(["Thanks", 5, "Send stems"]), d.owner);
  assert.deepEqual(await read(), ["Thanks", "Send stems"]);
  await q.run("UPDATE users SET reply_templates = ? WHERE id = ?", JSON.stringify(Array.from({ length: 14 }, (_, i) => `t${i}`)), d.owner);
  assert.equal((await read()).length, 10);
  await q.run("UPDATE users SET reply_templates = 'not json' WHERE id = ?", d.owner);
  assert.deepEqual(await read(), []);
});

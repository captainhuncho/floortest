import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Add to review queue / Add to Prepare from a Projects track (board #406): the track stays in its project, the desk
// gets its own copy in the queue, no receipt or email goes to anyone, and the copy doesn't take desk room. Anyone on the
// desk may; another desk or a signed-out caller gets nothing.
process.env.DATA_DIR = testDataDir("ft-project-track-actions-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function desk() {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `ptadd${n}@example.test`, `Desk ${n}`, `ptadddesk${n}`, t, t,
  ))!.id);
}

async function libraryTrack(owner: number, title = "Night Bus") {
  const { q, now } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const key = `library/${owner}/${++serial}.mp3`;
  await (await storage()).put(key, new Uint8Array(2048).fill(7), "audio/mpeg");
  return Number((await q.get<{ id: number }>(
    "INSERT INTO library_tracks (user_id, title, artist, file_key, original_name, mime, size, duration, created_at) VALUES (?, ?, 'Ama', ?, 'n.mp3', 'audio/mpeg', 2048, 61, ?) RETURNING id",
    owner, title, key, now(),
  ))!.id);
}

const req = (token: string | null, route: string) =>
  new Request(`http://localhost${route}`, { method: "POST", headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" } });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.77", fn)).answer as Response;
const params = (trackId: string) => ({ params: Promise.resolve({ trackId }) }) as never;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(new Request("http://localhost/api/v1/terms", { headers: { authorization: `Bearer ${accessToken}` } })))).json();
  await run(async () =>
    terms.POST(new Request("http://localhost/api/v1/terms", { method: "POST", headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" }, body: JSON.stringify({ tick: true, hash: state.hash }) })),
  );
  return accessToken;
}

const add = async (token: string | null, to: "review" | "prepare", id: string | number) =>
  run(async () => (await import(`../src/app/api/v1/projects/tracks/[trackId]/${to}/route`)).POST(req(token, `/api/v1/projects/tracks/${id}/${to}`), params(String(id))));

async function queueRow(id: number) {
  const { q } = await import("../src/lib/db");
  return q.get<{ user_id: number; token: string | null; file_key: string; project_track_id: number; decision: string | null; set_cleared_at: number | null; title: string }>(
    "SELECT user_id, token, file_key, project_track_id, decision, set_cleared_at, title FROM tracks WHERE id = ?",
    id,
  );
}

test("Add to review queue: a copy in the queue, the Projects track stays, no receipt or email, no desk room taken", async () => {
  const { q } = await import("../src/lib/db");
  const { capacity } = await import("../src/lib/desk");
  const { storage } = await import("../src/lib/storage");
  const a = await desk();
  const tok = await signedIn(a);
  const lt = await libraryTrack(a);
  const before = await capacity({ id: a, plan: "pro" });
  const mail = (await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM outbox"))!.n;

  const res = await add(tok, "review", lt);
  assert.equal(res.status, 201);
  const { trackId, already } = await res.json();
  assert.equal(already, false);
  const row = (await queueRow(trackId))!;
  assert.equal(row.user_id, a);
  assert.equal(row.project_track_id, lt);
  assert.equal(row.decision, null, "in the review queue, not decided");
  assert.equal(row.token, null, "no receipt");
  assert.equal((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM outbox"))!.n, mail, "no email to anyone");
  const lib = (await q.get<{ file_key: string }>("SELECT file_key FROM library_tracks WHERE id = ?", lt))!;
  assert.ok(lib, "the track stays in its project");
  assert.notEqual(row.file_key, lib.file_key, "the queue track has its own file");
  assert.ok(await (await storage()).head(row.file_key), "and the copy exists");
  assert.equal((await capacity({ id: a, plan: "pro" })).used, before.used, "it doesn't take desk room");
  const ev = await q.get<{ detail: string }>("SELECT detail FROM events WHERE track_id = ? AND type = 'submitted'", trackId);
  assert.equal(ev?.detail, "added from your projects");

  const again = await add(tok, "review", lt);
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { trackId, already: true }, "added twice: the same queue track");
});

test("Add to Prepare: kept into the current batch; an existing copy is kept again", async () => {
  const a = await desk();
  const tok = await signedIn(a);
  const lt = await libraryTrack(a, "Kept One");
  const res = await add(tok, "prepare", lt);
  assert.equal(res.status, 201);
  const { trackId } = await res.json();
  const row = (await queueRow(trackId))!;
  assert.equal(row.decision, "kept");
  assert.equal(row.set_cleared_at, null);

  const lt2 = await libraryTrack(a, "Later Kept");
  const first = await (await add(tok, "review", lt2)).json();
  assert.equal((await queueRow(first.trackId))!.decision, null);
  const kept = await add(tok, "prepare", lt2);
  assert.equal(kept.status, 200);
  assert.equal((await kept.json()).trackId, first.trackId);
  assert.equal((await queueRow(first.trackId))!.decision, "kept", "the copy already in the queue moves to Prepare");
});

test("only the desk's own tracks: another desk, signed out or a bad id get nothing", async () => {
  const { q } = await import("../src/lib/db");
  const a = await desk();
  const b = await desk();
  const tokB = await signedIn(b);
  const lt = await libraryTrack(a, "Not Yours");
  for (const to of ["review", "prepare"] as const) {
    assert.equal((await add(tokB, to, lt)).status, 404, `${to}: another desk's track is not found`);
    assert.equal((await add(null, to, lt)).status, 401, `${to}: signed out`);
    for (const bad of ["0", "01", "-1", "1e3", "abc"]) assert.equal((await add(tokB, to, bad)).status, 404, `${to}: ${bad}`);
  }
  assert.equal((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM tracks WHERE project_track_id = ?", lt))!.n, 0, "nothing was made");
});

test("Members on the desk can add; someone who isn't on it can't", async () => {
  const { q, now } = await import("../src/lib/db");
  const { addProjectTrack } = await import("../src/lib/project-track-actions");
  const owner = await desk();
  const mate = await desk();
  const stranger = await desk();
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", owner, mate, now());
  const lt = await libraryTrack(owner, "Team Track");
  const asMember = { id: owner, actor_id: mate, role: "member", plan: "pro" } as never;
  const asStranger = { id: owner, actor_id: stranger, role: "member", plan: "pro" } as never;

  const r = await addProjectTrack(asMember, lt, "prepare");
  assert.ok(r.ok, "a Member adds to the desk's Prepare");
  const row = (await queueRow(r.trackId))!;
  assert.equal(row.user_id, owner);
  assert.equal(row.decision, "kept");
  const who = await q.get<{ decided_by: number; decided_role: string }>("SELECT decided_by, decided_role FROM tracks WHERE id = ?", r.trackId);
  assert.deepEqual([Number(who!.decided_by), who!.decided_role], [mate, "member"]);

  const s = await addProjectTrack(asStranger, lt, "review");
  assert.equal(s.ok, false);
  assert.equal(!s.ok && s.status, 404, "someone not on the desk finds nothing");
});

test("every path that adds checks the Terms and limits how often", async () => {
  const fs = await import("node:fs");
  for (const to of ["review", "prepare"]) {
    const src = fs.readFileSync(`src/app/api/v1/projects/tracks/[trackId]/${to}/route.ts`, "utf8");
    assert.match(src, /appDesk\(req, "member"\)/, `${to}: Terms`);
    assert.match(src, /allow\("app_project_add"/, `${to}: rate limit`);
  }
});

test("a Projects copy reads From your projects in the queue and Prepare, never the owner's name or email", async () => {
  const { q } = await import("../src/lib/db");
  const { loadRows } = await import("../src/app/dashboard/rows");
  const a = await desk();
  const tok = await signedIn(a);
  const owner = (await q.get<{ email: string; name: string }>("SELECT email, name FROM users WHERE id = ?", a))!;
  const inQueue = await (await add(tok, "review", await libraryTrack(a, "Queue Copy"))).json();
  const inPrepare = await (await add(tok, "prepare", await libraryTrack(a, "Prepare Copy"))).json();

  const queue = await run(async () => (await import("../src/app/api/v1/queue/route")).GET(new Request("http://localhost/api/v1/queue", { headers: { authorization: `Bearer ${tok}` } })));
  const body = await queue.text();
  const row = (JSON.parse(body).tracks as { id: number; sender: string }[]).find((t) => t.id === inQueue.trackId)!;
  assert.equal(row.sender, "From your projects");
  assert.ok(!body.includes(owner.email), "the queue never carries the owner's email");

  const prepare = await loadRows(a, { inSet: true, actor: a });
  const p = prepare.find((t) => t.id === inPrepare.trackId)!;
  assert.equal(p.sender, "From your projects");
  assert.ok(!JSON.stringify(prepare).includes(owner.email));
  assert.notEqual(p.sender, owner.name);

  const { playerTrackState } = await import("../src/lib/desk");
  for (const { trackId } of [inQueue, inPrepare]) {
    const state = await playerTrackState({ id: a, actor_id: a }, trackId);
    assert.deepEqual([state?.sender, state?.fromProjects], ["", true], "the player gets no name to put in a sentence");
  }
});

test("nothing emails anyone about a Projects copy: listened, downloaded, played out, or a reply", async () => {
  const { q } = await import("../src/lib/db");
  const { markDownloaded, markPlayedOut } = await import("../src/lib/review");
  const a = await desk();
  const tok = await signedIn(a);
  const { trackId } = await (await add(tok, "prepare", await libraryTrack(a, "Silent Copy"))).json();
  const t = (await q.get<never>("SELECT * FROM tracks WHERE id = ?", trackId))!;
  const user = { ...(await q.get<object>("SELECT id, name, email, plan FROM users WHERE id = ?", a)), actor_id: a, role: "owner" } as never;
  const mail = async () => (await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM outbox"))!.n;
  const before = await mail();
  await markDownloaded(user, t);
  assert.ok(await q.get("SELECT 1 FROM tracks WHERE id = ? AND downloaded_at IS NOT NULL", trackId), "the download still counts");
  await markPlayedOut(user, t, "");
  assert.equal(await mail(), before, "no email for downloaded or played out");
  assert.ok(await q.get("SELECT 1 FROM events WHERE track_id = ? AND type = 'downloaded'", trackId), "the event is still logged");

  const reply = await run(async () =>
    (await import("../src/app/api/v1/tracks/[id]/reply/route")).POST(
      new Request(`http://localhost/api/v1/tracks/${trackId}/reply`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ body: "hi" }) }),
      { params: Promise.resolve({ id: String(trackId) }) } as never,
    ),
  );
  assert.deepEqual(await reply.json(), { status: "refused", message: "This track is from your projects, so there's no one to reply to." });
  assert.equal(await mail(), before, "no reply email");
  const fs = await import("node:fs");
  assert.match(fs.readFileSync("src/app/dashboard/actions/review.ts", "utf8"), /if \(await isProjectCopy\(desk\.id, trackId\)\) return \{ status: "refused", message: NO_REPLY_FROM_PROJECTS \};/, "the website reply refuses too");
  // Scoped to the asking desk: another desk's copy answers the same as a track that doesn't exist.
  const { isProjectCopy } = await import("../src/lib/project-track-actions");
  const other = await desk();
  assert.equal(await isProjectCopy(a, trackId), true);
  assert.equal(await isProjectCopy(other, trackId), false, "another desk's copy");
  assert.equal(await isProjectCopy(other, 999_999_999), false, "no such track");
});

test("a Projects copy offers no Reply: Prepare, the app, the List and the review panel", async () => {
  const { crateExtras } = await import("../src/app/dashboard/prepare/KeptCards");
  const { loadRows } = await import("../src/app/dashboard/rows");
  const a = await desk();
  const tok = await signedIn(a);
  const { trackId } = await (await add(tok, "prepare", await libraryTrack(a, "No Reply Copy"))).json();
  const rows = await loadRows(a, { inSet: true, actor: a });
  const { senders } = await crateExtras(a, rows);
  assert.ok(!(trackId in senders), "Prepare's menu gets no Reply for it");

  const prepare = await run(async () => (await import("../src/app/api/v1/prepare/route")).GET(new Request("http://localhost/api/v1/prepare", { headers: { authorization: `Bearer ${tok}` } })));
  const row = ((await prepare.json()).tracks as { id: number; canReply: boolean }[]).find((t) => t.id === trackId)!;
  assert.equal(row.canReply, false, "the app is told there's no Reply");

  const fs = await import("node:fs");
  const read = (f: string) => fs.readFileSync(f, "utf8");
  for (const page of ["list/SubmissionsList.tsx", "collections/[id]/page.tsx"]) assert.match(read(`src/app/dashboard/${page}`), /\.\.\.senderShown\(t\)/, `${page}: what a row says about a sender comes from one place (its own test: queue-refusals)`);
  assert.match(read("src/app/dashboard/prepare/KeptCardsList.tsx"), /canReply \? `Evaluation only: ask \$\{r\.sender\} before playing it out\.` : "Evaluation only: ask before playing it out\."/, "Prepare never says to ask From your projects");
  const list = read("src/app/dashboard/list/ListRows.tsx");
  assert.match(list, /if \(k === "r" && r\.canReply === false\) return;/, "R does nothing");
  assert.match(list, /r\.canReply === false \? \[\] : \[\{ label: `Reply to/, "the row's menu leaves Reply out");
  assert.match(list, /r\.canReply === false \? \(\s*\/\/ A copy added from Projects \(board #406\): nothing to reply to, so only Close\./, "no reply form");
  assert.match(read("src/app/dashboard/review/PlayingPanel.tsx"), /\{r\.canReply !== false && \(\s*<button type="button" onClick=\{\(\) => onSheet\("reply"\)\}/, "the Queue's panel leaves Reply out");
  assert.match(read("src/app/dashboard/review/QueueTable.tsx"), /reply: \(\) => onOpen\(\(r\) => r\.canReply !== false &&/, "and R does nothing in the Queue");
  assert.match(read("src/app/dashboard/ReviewPanel.tsx"), /onReply=\{fromProjects \? undefined : replyToSender/, "the panel's More menu has no Reply");
  assert.match(read("src/app/dashboard/review/NowReviewing.tsx"), /if \(!onReply\) return;/, "and R does nothing there");
});

test("no sender may call themselves From your projects, however it's typed", async () => {
  const { q } = await import("../src/lib/db");
  const { isReservedSenderName, readSubmission } = await import("../src/lib/submission");
  for (const name of ["From your projects", "  from YOUR projects ", "From​ your projects", "Frоm yоur prоjеcts", "Ｆｒｏｍ ｙｏｕｒ ｐｒｏｊｅｃｔｓ", "Fróm your projects", "From-your-projects.", "Fr0m y0ur pr0j3ct5", "Frøm yøur prøjects", "From yo\u057dr projects", "Fro\u043c your p\u0433ojects", "\ua730\u0280\u1d0f\u1d0d \u028f\u1d0f\u1d1c\u0280 \u1d18\u0280\u1d0f\u1d0a\u1d07\u1d04\u1d1b\ua731", "\u0192rom your projects", "Frorn your projects", "From your projects (Ama)", "Ama - From Your Projects", "Fr\u00f0m y\u00f0ur pr\u00f0jects"]) {
    assert.equal(isReservedSenderName(name), true, JSON.stringify(name));
  }
  for (const name of ["Ama", "From Accra", "Your projects crew", "From your project", "Фёдор Михайлович Достоевский", "山田太郎 プロジェクト", "Kofi from your prom", "Projects from your town"]) assert.equal(isReservedSenderName(name), false, name);

  const a = await desk();
  const receiver = (await q.get<never>("SELECT * FROM users WHERE id = ?", a))!;
  const body = { fileName: "t.mp3", title: "T", genre: "House", mix_status: "mastered", release_status: "unsigned", name: "From Your Projects", email: "x@example.test", size: 1000 };
  assert.deepEqual(await readSubmission(body, receiver, null), { error: "Please use your own name.", status: 400 });
});

test("two quick adds of the same track make one copy; the second says it's already there", async () => {
  const { q } = await import("../src/lib/db");
  const { addProjectTrack } = await import("../src/lib/project-track-actions");
  const a = await desk();
  const lt = await libraryTrack(a, "Double Tap");
  const me = { id: a, actor_id: a, role: "owner", plan: "pro" } as never;
  const [one, two] = await Promise.all([addProjectTrack(me, lt, "review"), addProjectTrack(me, lt, "prepare")]);
  assert.ok(one.ok && two.ok);
  assert.equal(one.ok && two.ok && one.trackId, two.ok && two.trackId, "the same track");
  assert.deepEqual([one.ok && one.already, two.ok && two.already].sort(), [false, true]);
  const n = await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM tracks WHERE user_id = ? AND project_track_id = ? AND deleted_at IS NULL", a, lt);
  assert.equal(n!.n, 1, "one copy on the desk");
  const spare = await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM storage_deletions WHERE reason = 'project track already added'");
  assert.ok(spare && spare.n >= 1, "the unused file copy is queued for deletion");
});

test("a Projects copy gets no digest, no 14-day reminder and no stems request: nothing is emailed", async () => {
  const { q, now } = await import("../src/lib/db");
  const { sendDigest } = await import("../src/lib/notify");
  const { runNudges } = await import("../src/lib/jobs");
  const { requestStems } = await import("../src/lib/stems");
  const a = await desk();
  await q.run("INSERT INTO feature_switches (feature, plans, users, updated_at) VALUES ('stems', '[\"pro\"]', '[]', ?) ON CONFLICT (feature) DO UPDATE SET plans = '[\"pro\"]'", now());
  const tok = await signedIn(a);
  const { trackId } = await (await add(tok, "review", await libraryTrack(a, "Quiet Copy"))).json();
  await q.run("UPDATE tracks SET created_at = ? WHERE id = ?", now() - 15 * 86_400_000, trackId);
  const mailFor = async () => (await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM outbox WHERE user_id = ? OR body LIKE '%Quiet Copy%'", a))!.n;
  const before = await mailFor();

  assert.equal(await sendDigest(a), 0, "the digest has nothing to say about it");
  await runNudges(now());
  const row = await q.get<{ nudged_at: number | null; stems_requested_at: number | null }>("SELECT nudged_at, stems_requested_at FROM tracks WHERE id = ?", trackId);
  assert.equal(row!.nudged_at, null, "no reminder");
  const user = { ...(await q.get<object>("SELECT id, name, email, plan FROM users WHERE id = ?", a)), actor_id: a, role: "owner" } as never;
  await requestStems(user, (await q.get<never>("SELECT * FROM tracks WHERE id = ?", trackId))!);
  assert.equal((await q.get<{ stems_requested_at: number | null }>("SELECT stems_requested_at FROM tracks WHERE id = ?", trackId))!.stems_requested_at, null, "no stems request");
  assert.equal(await mailFor(), before, "no email at all");
});

test("a Projects copy is never counted or named as the owner's send: bell, search, analytics, contacts, Sent, Move all", async () => {
  const { q } = await import("../src/lib/db");
  const { notificationsFor } = await import("../src/lib/notifications");
  const { searchDesk } = await import("../src/lib/search");
  const { perDay, whoSent } = await import("../src/lib/analytics");
  const { contactHistory } = await import("../src/lib/contact");
  const { sentBy } = await import("../src/lib/sent");
  const { ownCollectionTrackCount } = await import("../src/lib/library");
  const a = await desk();
  const tok = await signedIn(a);
  const owner = (await q.get<{ id: number; name: string; email: string; email_verified_at: number }>("SELECT id, name, email, email_verified_at FROM users WHERE id = ?", a))!;
  const { trackId } = await (await add(tok, "review", await libraryTrack(a, "Zanzibar Copy"))).json();
  const me = { ...(await q.get<object>("SELECT * FROM users WHERE id = ?", a)), actor_id: a, role: "owner" } as never;

  const bell = await notificationsFor(me);
  const ring = bell.items.find((n) => String(n.title).includes("Zanzibar Copy"))!;
  assert.equal(ring.detail, "from your projects");
  const hits = await searchDesk({ id: a, actor_id: a, role: "owner" }, "Zanzibar");
  assert.equal(hits.find((h) => h.kind === "track" && h.id === trackId)!.detail, "from your projects");

  const day = 86_400_000;
  const range = { from: Date.now() - day, to: Date.now() + day, prev: null } as never;
  assert.equal((await perDay(me, range)).totals.in, 0, "not counted as a track in");
  assert.equal((await whoSent(me, range)).total, 0, "the owner isn't listed as a sender");
  const sender = (await q.get<{ sender_id: number }>("SELECT sender_id FROM tracks WHERE id = ?", trackId))!.sender_id;
  const history = await contactHistory(a, a, sender, 10);
  assert.equal(history.sent, 0, "not in the owner's contact history");
  assert.equal(history.tracks.length, 0);
  assert.equal((await sentBy(owner)).length, 0, "not in the owner's Sent");
  assert.equal(await ownCollectionTrackCount(me), 0, "Move all can't copy it back into Projects");
});

test("blank-drawing letters and symbol look-alikes can't sneak the reserved name past the check", async () => {
  const { isReservedSenderName } = await import("../src/lib/submission");
  const label = "From your projects";
  for (const blank of ["ㅤ", "ᅟ", "ᅠ", "ﾠ", "⠀"]) {
    for (let i = 0; i <= label.length; i++) {
      const name = label.slice(0, i) + blank + label.slice(i);
      assert.equal(isReservedSenderName(name), true, `blank U+${blank.codePointAt(0)!.toString(16)} at ${i}`);
    }
    assert.equal(isReservedSenderName(label.replaceAll(" ", blank)), true, `blank U+${blank.codePointAt(0)!.toString(16)} for the spaces`);
  }
  for (const name of ["From your project$", "From your projec+s", "From your proje(ts", "From your proje<ts", "Fr0m y0ur pr0jects!", "From your proje#ts", "From your pro*ects", "@From your projects"]) {
    assert.equal(isReservedSenderName(name), true, name);
  }
  for (const name of ["Ama $ Kofi", "DJ K!d", "Projects + friends", "From your ears to mine"]) assert.equal(isReservedSenderName(name), false, name);
  // One letter swapped for another plain letter, with the other 15 right.
  for (const name of ["From your proiects", "From your prolects", "From your pro|ects", "From your pro!ects", "From yovr projects"]) {
    assert.equal(isReservedSenderName(name), true, name);
  }
  assert.equal(isReservedSenderName("From your project"), false, "15 letters, no swap");
});

test("bidi controls never reach a sender's stored name", async () => {
  const { q } = await import("../src/lib/db");
  const { readSubmission } = await import("../src/lib/submission");
  const a = await desk();
  const receiver = (await q.get<never>("SELECT * FROM users WHERE id = ?", a))!;
  const body = { fileName: "t.mp3", title: "T", genre: "House", mix_status: "mastered", release_status: "unsigned", email: "y@example.test", sender_instagram: "@ama", artist: "Ama", ai_use: "none", size: 1000 };
  for (const name of ["\u202eStcejorp ruoy morF", "Ama\u2066 Kofi\u2069", "\u200fAma\u200e", "\u061cAma\u202a\u202b\u202c\u202d"]) {
    const read = await readSubmission({ ...body, name }, receiver, null);
    assert.ok("meta" in read, JSON.stringify(read));
    assert.ok(!/[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/u.test(read.meta.name), JSON.stringify(read.meta.name));
  }
});

test("a copy that doesn't match its source's fingerprint is refused and its file goes", async () => {
  const { q, now } = await import("../src/lib/db");
  const { addProjectTrack } = await import("../src/lib/project-track-actions");
  const a = await desk();
  const lt = await libraryTrack(a, "Changed Source");
  const key = (await q.get<{ file_key: string }>("SELECT file_key FROM library_tracks WHERE id = ?", lt))!.file_key;
  await q.run("INSERT INTO file_digests (file_key, sha256, size, checked_at, status) VALUES (?, ?, 2048, ?, 'ok')", key, "0".repeat(64), now());
  const me = { id: a, actor_id: a, role: "owner", plan: "pro" } as never;
  const r = await addProjectTrack(me, lt, "review");
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.status, 409);
  assert.equal((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM tracks WHERE user_id = ? AND project_track_id = ?", a, lt))!.n, 0, "nothing on the desk");
  assert.ok(await q.get("SELECT 1 FROM storage_deletions WHERE reason = 'project track copy didn''t match'"), "the copy is queued for deletion");

  const { createHash } = await import("node:crypto");
  const good = await libraryTrack(a, "Same Source");
  const gkey = (await q.get<{ file_key: string }>("SELECT file_key FROM library_tracks WHERE id = ?", good))!.file_key;
  await q.run("INSERT INTO file_digests (file_key, sha256, size, checked_at, status) VALUES (?, ?, 2048, ?, 'ok')", gkey, createHash("sha256").update(new Uint8Array(2048).fill(7)).digest("hex"), now());
  assert.ok((await addProjectTrack(me, good, "review")).ok, "a matching copy goes through");
});

test("verifying an outsider-made sender row for the owner's email takes the owner's name and drops the links", async () => {
  const { q, now } = await import("../src/lib/db");
  const { addProjectTrack } = await import("../src/lib/project-track-actions");
  const a = await desk();
  const owner = (await q.get<{ email: string; name: string }>("SELECT email, name FROM users WHERE id = ?", a))!;
  await q.run("INSERT INTO senders (user_id, email, name, created_at, links) VALUES (?, ?, 'Totally The Owner', ?, '[\"https://example.test/x\"]')", a, owner.email, now());
  const me = { id: a, actor_id: a, role: "owner", plan: "pro" } as never;
  assert.ok((await addProjectTrack(me, await libraryTrack(a, "Verify Row"), "review")).ok);
  const row = (await q.get<{ name: string; links: string; verified_at: number | null }>("SELECT name, links, verified_at FROM senders WHERE user_id = ? AND email = ?", a, owner.email))!;
  assert.equal(row.name, owner.name);
  assert.equal(row.links, "[]");
  assert.ok(row.verified_at);
});

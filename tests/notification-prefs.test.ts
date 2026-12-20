import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";
import http from "node:http";

// A choice per kind of notification (board #434 part B): defaults, each person's own rows only, the bell leaving out
// what a person turned off, and the app's settings API reading and saving the choices.
process.env.DATA_DIR = testDataDir("ft-notification-prefs-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
// The mail module reads the test sink's address once, when it loads: a fixed loopback port for this file.
const SINK_PORT = 41000 + (process.pid % 2000);
process.env.MAIL_SINK_URL = `http://127.0.0.1:${SINK_PORT}/`;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function person() {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `prefs${n}@example.test`, `Prefs ${n}`, `prefsdesk${n}`, t, t,
  ))!.id);
}

const run = async (fn: () => Promise<Response>, ip = "203.0.113.90") => (await inRequest(new Map(), ip, fn)).answer as Response;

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

const settings = async (token: string, method: "GET" | "POST", body?: unknown) => {
  const route = await import("../src/app/api/v1/settings/notifications/route");
  const r = new Request("http://localhost/api/v1/settings/notifications", {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return run(async () => (method === "GET" ? route.GET(r) : route.POST(r)));
};

test("no rows means the defaults; unknown kinds or choices are refused whole", async () => {
  const { choicesFor, readChoices, DEFAULT_CHOICES } = await import("../src/lib/notification-prefs");
  const a = await person();
  assert.deepEqual(await choicesFor(a), DEFAULT_CHOICES);
  assert.deepEqual(readChoices({ plays: "off", downloads: "email" }), { plays: "off", downloads: "email" });
  assert.equal(readChoices({ plays: "loud" }), null);
  assert.equal(readChoices({ everything: "off" }), null);
  assert.equal(readChoices(["plays"]), null);
  assert.equal(readChoices(null), null);
});

test("each person sees and changes only their own choices", async () => {
  const { q, asPerson } = await import("../src/lib/db");
  const { choicesFor, saveChoices } = await import("../src/lib/notification-prefs");
  const a = await person();
  const b = await person();
  await saveChoices(a, { plays: "off" });
  await saveChoices(b, { plays: "email" });
  assert.equal((await choicesFor(a)).plays, "off");
  assert.equal((await choicesFor(b)).plays, "email");
  // Saving again updates the same row.
  await saveChoices(a, { plays: "in_app" });
  assert.equal((await q.all("SELECT kind FROM notification_prefs WHERE user_id = ?", a)).length, 1);

  // As B: A's row can't be read, changed, deleted, or written in A's name.
  const seen = await asPerson(b, () => q.all<{ user_id: number }>("SELECT user_id FROM notification_prefs"));
  assert.deepEqual(seen.map((r) => Number(r.user_id)), [b]);
  await asPerson(b, () => q.run("UPDATE notification_prefs SET channel = 'off' WHERE user_id = ?", a));
  await asPerson(b, () => q.run("DELETE FROM notification_prefs WHERE user_id = ?", a));
  assert.equal((await choicesFor(a)).plays, "in_app");
  await assert.rejects(asPerson(b, () => q.run("INSERT INTO notification_prefs (user_id, kind, channel, updated_at) VALUES (?, 'opens', 'off', 1)", a)));
  assert.equal((await choicesFor(a)).opens, "in_app");
});

test("the bell leaves out a kind the person turned off, and brings it back when turned on", async () => {
  const { q, now } = await import("../src/lib/db");
  const { notificationsFor } = await import("../src/lib/notifications");
  const { saveChoices } = await import("../src/lib/notification-prefs");
  const a = await person();
  const ann = Number((await q.get<{ id: number }>("INSERT INTO announcements (title, body, href, created_at) VALUES ('Hello', 'b', '/dashboard', ?) RETURNING id", now()))!.id);
  await q.run("INSERT INTO announcement_recipients (announcement_id, user_id) VALUES (?, ?)", ann, a);
  const row = await q.get<Record<string, unknown>>("SELECT * FROM users WHERE id = ?", a);
  const user = { ...row, id: a, actor_id: a, role: "owner" } as never as import("../src/lib/db").User;
  const titles = async () => (await notificationsFor(user)).items.map((i) => i.title);
  assert.ok((await titles()).includes("Hello"));
  await saveChoices(a, { announcements: "off" });
  assert.ok(!(await titles()).includes("Hello"));
  await saveChoices(a, { announcements: "in_app" });
  assert.ok((await titles()).includes("Hello"));
});

test("the paused notice points to the Floor, or gives the day the link reopens", async () => {
  const { q, now } = await import("../src/lib/db");
  const { notificationsFor } = await import("../src/lib/notifications");
  const a = await person();
  const row = await q.get<Record<string, unknown>>("SELECT * FROM users WHERE id = ?", a);
  const paused = async (until: number | null) => {
    const user = { ...row, id: a, actor_id: a, role: "owner", paused_at: now(), pause_until: until } as never as import("../src/lib/db").User;
    return (await notificationsFor(user)).items.find((i) => i.id === "paused");
  };
  assert.equal((await paused(null))?.detail, "Turn it back on from the Floor.");
  assert.equal((await paused(null))?.href, "/dashboard/floor");
  assert.match((await paused(now() + 3 * 86_400_000))?.detail ?? "", /^Reopens /);
});

test("settings API: kinds come back with the alerts, save partially, and bad choices change nothing", async () => {
  const a = await person();
  const token = await signedIn(a);
  const first = await (await settings(token, "GET")).json();
  assert.equal(first.kinds.plays, "in_app");
  assert.equal(first.kinds.submissions, "email");

  const saved = await settings(token, "POST", { kinds: { plays: "off", downloads: "email" } });
  assert.equal(saved.status, 200);
  const after = await saved.json();
  assert.equal(after.kinds.plays, "off");
  assert.equal(after.kinds.downloads, "email");
  assert.equal(after.kinds.opens, "in_app");
  assert.equal(after.mode, first.mode);

  assert.equal((await settings(token, "POST", { kinds: { plays: "loud" } })).status, 400);
  assert.equal((await settings(token, "POST", { kinds: { nope: "off" } })).status, 400);
  assert.equal((await settings(token, "POST", { kinds: "off" })).status, 400);
  assert.equal((await (await settings(token, "GET")).json()).kinds.plays, "off");
});

async function senderTrack(owner: number, title: string) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const s = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'Sam', ?) RETURNING id", owner, `snd-${owner}-${title}@x.io`, t))!.id;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?,?,?,'A',?,'k','a.wav','audio/wav',1,?) RETURNING id",
    owner, s, title, `tok-${owner}-${title}`, t,
  ))!.id);
}

async function linkPlay(owner: number) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const link = (await q.get<{ id: number }>(
    "INSERT INTO music_links (id_hash, user_id, kind, item_id, created_at, expires_at) VALUES (?, ?, 'track', 1, ?, ?) RETURNING id",
    `h-${owner}-${t}-${Math.random()}`, owner, t, t + 86_400_000,
  ))!.id;
  await q.run("INSERT INTO music_link_plays (link_id, track_id, ip_hash, at) VALUES (?, 1, 'x', ?)", link, t);
}

const mailsTo = async (id: number) => {
  const { q } = await import("../src/lib/db");
  return q.all<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE user_id = ? ORDER BY id", id);
};

test("security is always email: it can't be set to anything else, and is never stored", async () => {
  const { readChoices, choicesFor, KIND_CHANNELS } = await import("../src/lib/notification-prefs");
  const { q } = await import("../src/lib/db");
  assert.deepEqual(KIND_CHANNELS.security, ["email"]);
  assert.equal(readChoices({ security: "off" }), null);
  assert.equal(readChoices({ security: "in_app" }), null);
  assert.deepEqual(readChoices({ security: "email", plays: "off" }), { plays: "off" }, "security: email is accepted and left out");
  // Email only where an email is sent: never for kinds the bell alone shows.
  assert.equal(readChoices({ opens: "email" }), null);
  assert.equal(readChoices({ announcements: "email" }), null);

  const a = await person();
  const token = await signedIn(a);
  assert.equal((await settings(token, "POST", { kinds: { security: "off" } })).status, 400);
  assert.equal((await settings(token, "POST", { kinds: { security: "in_app" } })).status, 400);
  assert.equal((await settings(token, "POST", { kinds: { requests: "email" } })).status, 400);
  const ok = await (await settings(token, "POST", { kinds: { security: "email" } })).json();
  assert.equal(ok.kinds.security, "email");
  assert.deepEqual(ok.kindChoices.security, ["email"]);
  assert.deepEqual(ok.kindChoices.plays, ["in_app", "email", "off"]);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM notification_prefs WHERE user_id = ? AND kind = 'security'", a), 0);
  // The table itself refuses a security row, and a row the kind doesn't allow is read as the default.
  await assert.rejects(q.run("INSERT INTO notification_prefs (user_id, kind, channel, updated_at) VALUES (?, 'security', 'off', 1)", a));
  await q.run("INSERT INTO notification_prefs (user_id, kind, channel, updated_at) VALUES (?, 'opens', 'email', 1)", a);
  assert.equal((await choicesFor(a)).opens, "in_app");
  assert.equal((await choicesFor(a)).security, "email");
});

test("new tracks: emailed only when set to email; in the app or off sends nothing, straight away or in the digest", async () => {
  const { q } = await import("../src/lib/db");
  const { notifyNewSubmission, sendDigest } = await import("../src/lib/notify");
  const { saveChoices } = await import("../src/lib/notification-prefs");
  for (const [channel, mails] of [["email", 1], ["in_app", 0], ["off", 0]] as const) {
    // Straight away.
    const a = await person();
    await q.run("UPDATE users SET notify_submissions = 'instant' WHERE id = ?", a);
    if (channel !== "email") await saveChoices(a, { submissions: channel });
    await notifyNewSubmission(a, await senderTrack(a, `now-${channel}`));
    assert.equal((await mailsTo(a)).length, mails, `instant, ${channel}`);
    // In the digest.
    const b = await person();
    await q.run("UPDATE users SET notify_submissions = 'digest' WHERE id = ?", b);
    if (channel !== "email") await saveChoices(b, { submissions: channel });
    await senderTrack(b, `later-${channel}`);
    assert.equal(await sendDigest(b), mails, `digest, ${channel}`);
    assert.equal((await mailsTo(b)).length, mails, `digest mail, ${channel}`);
  }
});

test("the digest: plays by email arrive even with track emails off; in the app or off they don't; a second run sends nothing", async () => {
  const { q, now } = await import("../src/lib/db");
  const { runDigests, sendDigest } = await import("../src/lib/notify");
  const { saveChoices } = await import("../src/lib/notification-prefs");
  const hourAgo = now() - 3_600_000;
  const setUp = async (plays: "email" | "in_app" | "off") => {
    const a = await person();
    // Track emails off, digest hour already passed today, never sent.
    await q.run("UPDATE users SET notify_submissions = 'off', digest_hour = ?, tz = 'UTC', last_digest_at = NULL WHERE id = ?", new Date(hourAgo).getUTCHours(), a);
    await saveChoices(a, { plays });
    await linkPlay(a);
    await senderTrack(a, "unsent");
    return a;
  };
  const byEmail = await setUp("email");
  const inApp = await setUp("in_app");
  const off = await setUp("off");
  await runDigests();
  const mail = await mailsTo(byEmail);
  assert.equal(mail.length, 1, "plays by email reach someone whose track emails are off");
  assert.match(mail[0].body, /1 play through your links/);
  assert.doesNotMatch(mail[0].body, /unsent/, "no track lines: their track emails are off");
  assert.equal((await mailsTo(inApp)).length, 0);
  assert.equal((await mailsTo(off)).length, 0);
  // Its one-click unsubscribe stops play and download emails (back to the bell), not track emails.
  const { applyUnsubscribe } = await import("../src/lib/unsubscribe");
  const { choicesFor } = await import("../src/lib/notification-prefs");
  const { unsubToken } = await import("../src/lib/unsubscribe");
  const { deliver } = await import("../src/lib/mail");
  const email = (await q.get<{ email: string }>("SELECT email FROM users WHERE id = ?", byEmail))!.email;
  const token = unsubToken(byEmail, "activity", email);
  const sent: { to: string; body: string }[] = [];
  const sink = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => { sent.push(JSON.parse(raw)); res.end("ok"); });
  });
  await new Promise<void>((r) => sink.listen(SINK_PORT, "127.0.0.1", r));
  try {
    const id = (await q.get<{ id: number }>("SELECT id FROM outbox WHERE user_id = ? ORDER BY id DESC LIMIT 1", byEmail))!.id;
    await deliver(id);
  } finally {
    sink.close();
  }
  assert.ok(sent.find((m) => m.to === email)?.body.includes(`/unsubscribe/${token}`), "the digest's link is the play-and-download unsubscribe");
  const other = await setUp("email");
  await saveChoices(other, { downloads: "email" });
  assert.equal((await applyUnsubscribe(token))?.kind, "activity");
  const after = await choicesFor(byEmail);
  assert.deepEqual([after.plays, after.downloads], ["in_app", "in_app"]);
  assert.equal((await choicesFor(other)).plays, "email", "only that account changes");
  await saveChoices(byEmail, { plays: "email" });
  // Run again (and straight after, as two overlapping runs would): nothing more.
  await runDigests();
  await linkPlay(byEmail);
  await q.run("UPDATE users SET last_digest_at = NULL WHERE id = ?", byEmail);
  await Promise.all([sendDigest(byEmail), sendDigest(byEmail)]);
  assert.equal((await mailsTo(byEmail)).length, 2, "two runs at once send one digest");
});

test("a digest with new tracks and plays: its one link stops both kinds of email, and security mail stays on", async () => {
  const { q, now } = await import("../src/lib/db");
  const { sendDigest } = await import("../src/lib/notify");
  const { saveChoices, choicesFor } = await import("../src/lib/notification-prefs");
  const { applyUnsubscribe, unsubToken } = await import("../src/lib/unsubscribe");
  const { deliver } = await import("../src/lib/mail");
  const a = await person();
  await q.run("UPDATE users SET notify_submissions = 'digest', last_digest_at = ? WHERE id = ?", now() - 60_000, a);
  await saveChoices(a, { plays: "email", downloads: "email" });
  await senderTrack(a, "mixed-track");
  await linkPlay(a);
  assert.equal(await sendDigest(a), 1);
  const email = (await q.get<{ email: string }>("SELECT email FROM users WHERE id = ?", a))!.email;
  const token = unsubToken(a, "digest", email);
  const sent: { to: string; body: string }[] = [];
  const sink = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => { sent.push(JSON.parse(raw)); res.end("ok"); });
  });
  await new Promise<void>((r) => sink.listen(SINK_PORT, "127.0.0.1", r));
  try {
    const id = (await q.get<{ id: number }>("SELECT id FROM outbox WHERE user_id = ? ORDER BY id DESC LIMIT 1", a))!.id;
    await deliver(id);
  } finally {
    sink.close();
  }
  const body = sent.find((m) => m.to === email)?.body ?? "";
  assert.match(body, /mixed-track/);
  assert.match(body, /1 play through your links/);
  assert.ok(body.includes(`/unsubscribe/${token}`), "the mixed digest's link is the one that stops both");
  assert.equal((await applyUnsubscribe(token))?.kind, "digest");
  assert.equal((await q.get<{ notify_submissions: string }>("SELECT notify_submissions FROM users WHERE id = ?", a))!.notify_submissions, "off");
  const after = await choicesFor(a);
  assert.deepEqual([after.plays, after.downloads, after.security], ["in_app", "in_app", "email"]);
});

test("downloads follow their own choice in the digest", async () => {
  const { q, now } = await import("../src/lib/db");
  const { sendDigest } = await import("../src/lib/notify");
  const { saveChoices } = await import("../src/lib/notification-prefs");
  const a = await person();
  await q.run("UPDATE users SET notify_submissions = 'digest', last_digest_at = ? WHERE id = ?", now() - 60_000, a);
  await saveChoices(a, { plays: "off", downloads: "email" });
  await linkPlay(a);
  await sendDigest(a);
  assert.equal((await mailsTo(a)).length, 0, "a play with plays off, and no downloads: nothing to send");
});

test("collection alerts off: no closing or closed alert in the bell", async () => {
  const { q, now } = await import("../src/lib/db");
  const { notificationsFor } = await import("../src/lib/notifications");
  const { saveChoices } = await import("../src/lib/notification-prefs");
  const a = await person();
  const t = now();
  const c = Number((await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at, closes_at) VALUES (?, 'Winter', ?, ?) RETURNING id", a, t, t - 60_000))!.id);
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", c, a);
  const row = await q.get<Record<string, unknown>>("SELECT * FROM users WHERE id = ?", a);
  const user = { ...row, id: a, actor_id: a, role: "owner" } as never as import("../src/lib/db").User;
  const ids = async () => (await notificationsFor(user)).items.map((i) => i.id);
  assert.ok((await ids()).includes("closed"), "the closed alert shows by default");
  await saveChoices(a, { collection_alerts: "off" });
  assert.ok(!(await ids()).includes("closed"));
});

test("the bell reads past pages that a kind turned off emptied, and every page keeps paging", async () => {
  const { q, now } = await import("../src/lib/db");
  const { notificationsFor } = await import("../src/lib/notifications");
  const { saveChoices } = await import("../src/lib/notification-prefs");
  const { parseCursor } = await import("../src/lib/bell-cursor");
  const a = await person();
  const t = now();
  // One older row that stays visible (a link move), then five newer announcements.
  await q.run("INSERT INTO account_log (user_id, action, detail, created_at) VALUES (?, 'link_rerouted', 'Moved to Spring', ?)", a, t - 10_000);
  for (let i = 0; i < 5; i++) {
    const ann = Number((await q.get<{ id: number }>("INSERT INTO announcements (title, body, href, created_at) VALUES (?, 'b', '/dashboard', ?) RETURNING id", `News ${i}`, t - i))!.id);
    await q.run("INSERT INTO announcement_recipients (announcement_id, user_id) VALUES (?, ?)", ann, a);
  }
  const row = await q.get<Record<string, unknown>>("SELECT * FROM users WHERE id = ?", a);
  const user = { ...row, id: a, actor_id: a, role: "owner" } as never as import("../src/lib/db").User;
  await saveChoices(a, { announcements: "off" });

  // Two to a page: the first three pages are announcements only. The first page still finds the move.
  const first = await notificationsFor(user, { limit: 2 });
  assert.ok(first.items.some((i) => i.title.includes("Moved to Spring")), "the first page reads on to the visible row");
  assert.equal(first.next, null, "and ends where the history ends");
  // Paging from a later cursor reads on the same way.
  const fromNews = await notificationsFor(user, { before: parseCursor(`${t}.a.999999999`), limit: 2 });
  assert.ok(fromNews.items.some((i) => i.title.includes("Moved to Spring")));
  // Turned back on, the announcements page normally again, every page with its next.
  await saveChoices(a, { announcements: "in_app" });
  const seen: string[] = [];
  let page = await notificationsFor(user, { limit: 2 });
  for (let i = 0; i < 5; i++) {
    seen.push(...page.items.map((n) => n.title));
    if (!page.next) break;
    page = await notificationsFor(user, { before: parseCursor(page.next), limit: 2 });
  }
  assert.equal(seen.filter((x) => x.startsWith("News")).length, 5);
});

test("the website's choices: a member saves their own, never the desk's, and at most 30 times an hour", async () => {
  const { q, now } = await import("../src/lib/db");
  const { choicesFor } = await import("../src/lib/notification-prefs");
  const { createSession } = await import("../src/lib/auth");
  const { updateNoticeKinds } = await import("../src/app/dashboard/actions/settings");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
  const owner = await person();
  const member = await person();
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", owner, member, now());
  // Both have accepted the current Terms (a change is refused otherwise).
  await signedIn(owner);
  await signedIn(member);
  const jar = new Map<string, string>();
  await inRequest(jar, "10.9.0.7", () => createSession(member));
  jar.set("ft_desk", String(owner));
  const form = (kinds: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(kinds)) f.set(`kind_${k}`, v);
    return f;
  };
  const save = async (kinds: Record<string, string>) => {
    const out = await inRequest(jar, "10.9.0.7", () => updateNoticeKinds(undefined, form(kinds)), { dropAfter: true });
    assert.equal(out.redirect, undefined, `no redirect (${out.redirect})`);
    return out.answer as { ok?: boolean; error?: string };
  };

  assert.deepEqual(await save({ plays: "off" }), { ok: true });
  assert.equal((await choicesFor(member)).plays, "off", "the member's own choice");
  assert.equal((await choicesFor(owner)).plays, "in_app", "the desk owner's is untouched");
  assert.ok((await save({ security: "off" })).error, "security can't be turned off here either");

  await q.run("INSERT INTO rate_events (bucket, key, created_at) SELECT 'notice_kinds', ?, ? FROM generate_series(1, 30)", String(member), now());
  assert.ok((await save({ plays: "in_app" })).error, "the 31st save in an hour is refused");
  assert.equal((await choicesFor(member)).plays, "off", "and changes nothing");
});

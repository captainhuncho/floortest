import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's Contacts and Activity routes (board #560): every read and change is scoped to the desk appDesk checked,
// another desk's contact is the same 404 as one that doesn't exist, a Member can't block, input is read strictly,
// answers carry only the listed fields, and a teammate never sees the holder's own sign-ins in Activity.
process.env.DATA_DIR = testDataDir("ft-api-v1-contacts-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function account(plan = "pro") {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, ?, 'dj', 'UTC', ?, ?) RETURNING id",
    `contacts${n}@example.test`, `Desk ${n}`, `contactsacct${n}`, plan, t, t,
  ))!.id);
}

async function teamsOn() {
  const { q, now } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
}

async function join(team: number, person: number, role: "member" | "admin" = "member") {
  const { q, now } = await import("../src/lib/db");
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", team, person, role, now());
}

/** A sender on `desk` with one track carrying a message; returns the sender's id. */
async function contact(desk: number, name: string, message = "Hello from the booth") {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, ?, ?) RETURNING id", desk, `${name.toLowerCase().replace(/\W/g, "")}-${desk}-${++serial}@send.io`, name, t))!.id;
  await q.run(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key, message) VALUES (?, ?, ?, ?, 'A', 't.wav', 'audio/wav', 1, ?, ?, ?)",
    desk, sender, `tok-${desk}-${Math.random()}`, `${name} Track`, t, `audio/${desk}-${Math.random()}.wav`, message,
  );
  return sender;
}

const req = (token: string, route: string, { desk, body, method }: { desk?: number; body?: unknown; method?: string } = {}) =>
  new Request(`http://localhost${route}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { authorization: `Bearer ${token}`, ...(desk !== undefined ? { "x-floortest-desk": String(desk) } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.72", fn, { dropAfter: true })).answer as Response;
const params = (id: string) => ({ params: Promise.resolve({ id }) }) as never;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", { body: { tick: true, hash: state.hash } })));
  return accessToken;
}

const routes = {
  list: async (token: string, query = "", desk?: number) => run(async () => (await import("../src/app/api/v1/contacts/route")).GET(req(token, `/api/v1/contacts${query}`, { desk }))),
  search: async (token: string, input: unknown, desk?: number) => run(async () => (await import("../src/app/api/v1/contacts/route")).POST(req(token, "/api/v1/contacts", { desk, body: input }))),
  messages: async (token: string, query = "", desk?: number) =>
    run(async () => (await import("../src/app/api/v1/contacts/messages/route")).GET(req(token, `/api/v1/contacts/messages${query}`, { desk }))),
  one: async (token: string, id: string, desk?: number, query = "") =>
    run(async () => (await import("../src/app/api/v1/contacts/[id]/route")).GET(req(token, `/api/v1/contacts/${id}${query}`, { desk }), params(id))),
  reply: async (token: string, id: string, desk?: number, text = "Thanks, playing it Friday.") =>
    run(async () => (await import("../src/app/api/v1/contacts/[id]/reply/route")).POST(req(token, `/api/v1/contacts/${id}/reply`, { desk, body: { body: text } }), params(id))),
  note: async (token: string, id: string, desk?: number, text = "Good for the warm-up.") =>
    run(async () => (await import("../src/app/api/v1/contacts/[id]/notes/route")).POST(req(token, `/api/v1/contacts/${id}/notes`, { desk, body: { body: text } }), params(id))),
  block: async (token: string, id: string, desk?: number) =>
    run(async () => (await import("../src/app/api/v1/contacts/[id]/block/route")).POST(req(token, `/api/v1/contacts/${id}/block`, { desk, body: {} }), params(id))),
  unblock: async (token: string, id: string, desk?: number) =>
    run(async () => (await import("../src/app/api/v1/contacts/[id]/block/route")).DELETE(req(token, `/api/v1/contacts/${id}/block`, { desk, method: "DELETE" }), params(id))),
  activity: async (token: string, query = "", desk?: number) => run(async () => (await import("../src/app/api/v1/activity/route")).GET(req(token, `/api/v1/activity${query}`, { desk }))),
};

const answer = async (r: Response) => ({ status: r.status, body: await r.text() });

test("another desk's contact is the same 404 as one that doesn't exist, for reading, replying, notes and blocking", async () => {
  const mine = await account();
  const other = await account();
  const theirs = await contact(other, "Their Sender");
  const token = await signedIn(mine);
  for (const call of [routes.one, routes.reply, routes.note, routes.block, routes.unblock] as const) {
    const a = await answer(await call(token, String(theirs)));
    const b = await answer(await call(token, "999999"));
    const c = await answer(await call(token, "1e3"));
    assert.equal(a.status, 404, call.name);
    assert.deepEqual(a, b, "another desk's contact and a missing one answer alike");
    assert.deepEqual(a, c, "a malformed id is not found either");
  }
  // Nothing changed on the other desk.
  const { q } = await import("../src/lib/db");
  const s = await q.get<{ blocked_at: number | null }>("SELECT blocked_at FROM senders WHERE id = ?", theirs);
  assert.equal(s!.blocked_at, null);
  assert.equal((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM events WHERE sender_id = ? AND type IN ('note', 'reply')", theirs))!.n, 0);
  // Lists never carry another desk's people or messages.
  const list = JSON.stringify(await (await routes.list(token)).json());
  const msgs = JSON.stringify(await (await routes.messages(token)).json());
  assert.ok(!list.includes("Their Sender") && !msgs.includes("Their Sender"));
});

test("on a team desk a Member reads contacts but can't block: 403 on the desk's contact, 404 on another desk's", async () => {
  await teamsOn();
  const team = await account("team");
  const other = await account("team");
  const member = await account();
  await join(team, member);
  const ours = await contact(team, "Desk Sender");
  const theirs = await contact(other, "Elsewhere Sender");
  const token = await signedIn(member);
  const page = await routes.one(token, String(ours), team);
  assert.equal(page.status, 200);
  assert.equal((await page.json()).canBlock, false);
  assert.equal((await routes.block(token, String(ours), team)).status, 403);
  assert.equal((await routes.unblock(token, String(ours), team)).status, 403);
  assert.equal((await routes.block(token, String(theirs), team)).status, 404, "desk scope comes before the role");
  const { q } = await import("../src/lib/db");
  assert.equal((await q.get<{ blocked_at: number | null }>("SELECT blocked_at FROM senders WHERE id = ?", ours))!.blocked_at, null);
});

test("the owner blocks and unblocks; each change is logged once, and a repeat changes nothing", async () => {
  const owner = await account();
  const s = await contact(owner, "Block Me");
  const token = await signedIn(owner);
  assert.deepEqual(await (await routes.block(token, String(s))).json(), { blocked: true });
  assert.deepEqual(await (await routes.block(token, String(s))).json(), { blocked: true });
  const page = await (await routes.one(token, String(s))).json();
  assert.equal(page.contact.blocked, true);
  assert.equal(typeof page.contact.blockedAt, "number");
  assert.deepEqual(await (await routes.unblock(token, String(s))).json(), { blocked: false });
  const { q } = await import("../src/lib/db");
  const log = await q.all<{ action: string }>("SELECT action FROM account_log WHERE user_id = ? AND action IN ('blocked', 'unblocked') ORDER BY id", owner);
  assert.deepEqual(log.map((l) => l.action), ["blocked", "unblocked"]);
});

test("every answer carries only the listed fields", async () => {
  const { FIELDS } = await import("../src/lib/app-contacts");
  const owner = await account();
  const s = await contact(owner, "Field Check");
  const token = await signedIn(owner);
  await routes.note(token, String(s));
  const keys = (o: object) => Object.keys(o).sort();
  const same = (o: object, list: readonly string[], where: string) => assert.deepEqual(keys(o), [...list].sort(), where);

  const list = await (await routes.list(token)).json();
  same(list, FIELDS.list, "list");
  same(list.readout, FIELDS.readout, "readout");
  assert.ok(list.people.length > 0);
  for (const p of list.people) same(p, FIELDS.person, "person");

  const msgs = await (await routes.messages(token)).json();
  same(msgs, FIELDS.messages, "messages");
  assert.ok(msgs.messages.length > 0);
  for (const m of msgs.messages) {
    same(m, FIELDS.message, "message");
    if (m.track) same(m.track, FIELDS.messageTrack, "message track");
  }

  const page = await (await routes.one(token, String(s))).json();
  same(page, FIELDS.contactPage, "contact page");
  same(page.contact, FIELDS.contact, "contact");
  same(page.readout, FIELDS.contactReadout, "contact readout");
  assert.ok(page.conversation.length >= 2, "their message and the note");
  for (const l of page.conversation) {
    same(l, FIELDS.line, "conversation line");
    if (l.kind === "note") assert.equal(l.track, null);
    if (l.kind === "them") assert.deepEqual(l.track, { id: page.tracks[0].id, title: page.tracks[0].title });
  }
  for (const t of page.tracks) same(t, FIELDS.contactTrack, "track");

  for (const view of ["mine", "all", "decisions", "sent", "arrivals"]) {
    const a = await (await routes.activity(token, `?view=${view}`)).json();
    same(a, FIELDS.activity, `activity ${view}`);
    for (const e of a.entries) {
      same(e, FIELDS.entry, `entry ${view}`);
      same(e.who, FIELDS.who, `who ${view}`);
    }
  }
  // Nothing that looks like an address, device, token or file key, anywhere.
  const all = JSON.stringify([list, msgs, page]);
  assert.ok(!/ip_|user_agent|token|file_key|password|report/i.test(all));
});

test("input is read strictly: unknown filters and bad pages are 400, a long search is cut, ids must be plain digits", async () => {
  const owner = await account();
  await contact(owner, "Strict Input");
  const token = await signedIn(owner);
  assert.equal((await routes.list(token, "?show=all")).status, 400, "the app's names only");
  assert.equal((await routes.list(token, "?show=blocked")).status, 200);
  assert.equal((await routes.list(token, "?offset=-1")).status, 400);
  assert.equal((await routes.list(token, "?offset=abc")).status, 400);
  assert.equal((await routes.list(token, "?offset=999999")).status, 400);
  assert.equal((await routes.search(token, { q: "x".repeat(500) })).status, 200);
  assert.equal((await routes.search(token, { q: "' OR 1=1 --" })).status, 200);
  assert.equal((await (await routes.search(token, { q: "' OR 1=1 --" })).json()).people.length, 0, "nothing extra");
  assert.equal((await routes.search(token, { show: "all" })).status, 400, "the app's names only, in a search too");
  assert.equal((await routes.search(token, { offset: 999999 })).status, 400);
  for (const bad of [{ q: ["a"] }, { q: { a: 1 } }, { q: 1 }, { show: 1 }, { q: true }, { offset: [0] }, { offset: "5" }, [], "body", null]) {
    assert.equal((await routes.search(token, bad)).status, 400, JSON.stringify(bad));
  }
  const raw = (text: string, auth = token) =>
    run(async () => (await import("../src/app/api/v1/contacts/route")).POST(new Request("http://localhost/api/v1/contacts", { method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" }, body: text })));
  assert.equal((await raw("{not json")).status, 400, "bad JSON is not the everyone list");
  assert.equal((await raw(JSON.stringify({ q: "x".repeat(40 * 1024) }))).status, 400, "over the body limit");
  assert.equal((await raw("")).status, 200, "an empty body is the whole list");
  assert.equal((await raw("{not json", "not-a-token")).status, 401, "signed out with a bad body: 401, not 400");
  assert.equal((await routes.messages(token, "?from=everyone")).status, 400);
  assert.equal((await routes.activity(token, "?view=you")).status, 400);
  assert.equal((await routes.activity(token, "?offset=5000")).status, 400);
  assert.equal((await routes.one(token, "01")).status, 404);
});

test("a search is a POST: it finds by name, an empty body lists everyone, a GET with q is refused", async () => {
  const owner = await account();
  await contact(owner, "Body Search Person");
  await contact(owner, "Someone Else");
  const token = await signedIn(owner);
  const found = await (await routes.search(token, { q: "body search", show: "everyone", offset: 0 })).json();
  assert.deepEqual(found.people.map((p: { name: string }) => p.name), ["Body Search Person"]);
  assert.equal((await (await routes.search(token, {})).json()).people.length, 2, "an empty body is the whole list");
  const refused = await routes.list(token, "?q=body");
  assert.equal(refused.status, 400);
  assert.deepEqual(await refused.json(), { error: "Search with POST." });
  assert.equal((await routes.search("not-a-token", { q: "body" })).status, 401, "signed out: the same 401, before the input is judged");
  assert.equal((await routes.list("not-a-token", "?q=body")).status, 401);
});

test("a message preview is cut to 280 characters between whole characters, never inside an emoji", async () => {
  const { preview, PREVIEW_CHARS } = await import("../src/lib/app-contacts");
  const family = "👨‍👩‍👧";
  const text = "a".repeat(PREVIEW_CHARS - 1) + family + "tail";
  const cut = preview(text);
  assert.ok(cut.endsWith(family), "the whole emoji stays, with no ellipsis added");
  assert.equal([...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(cut)].length, PREVIEW_CHARS);
  assert.equal(preview("short"), "short");
});

test("a double-tapped note is saved once", async () => {
  const owner = await account();
  const s = await contact(owner, "Note Twice");
  const token = await signedIn(owner);
  assert.deepEqual(await (await routes.note(token, String(s), undefined, "Same words")).json(), { status: "saved" });
  assert.deepEqual(await (await routes.note(token, String(s), undefined, "Same words")).json(), { status: "repeat" });
  assert.equal((await routes.note(token, String(s), undefined, "   ")).status, 400);
  const { q } = await import("../src/lib/db");
  assert.equal((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM events WHERE sender_id = ? AND type = 'note'", s))!.n, 1);
});

test("a reply to a blocked contact is refused; a double-tapped reply goes once", async () => {
  const owner = await account();
  const s = await contact(owner, "Reply Twice");
  const token = await signedIn(owner);
  const first = await (await routes.reply(token, String(s))).json();
  assert.equal(first.status, "sent");
  assert.equal((await (await routes.reply(token, String(s))).json()).status, "repeat");
  await routes.block(token, String(s));
  assert.equal((await (await routes.reply(token, String(s), undefined, "Another one")).json()).status, "refused");
});

test("Activity: a teammate never sees the holder's sign-ins; the holder does; other views carry no account-log entries", async () => {
  await teamsOn();
  const team = await account("team");
  const member = await account();
  await join(team, member);
  const sender = await contact(team, "Activity Sender");
  const { logEvent } = await import("../src/lib/db");
  await logEvent({ user_id: team, sender_id: sender, track_id: null, type: "submitted", detail: "" });
  const { audit } = await import("../src/lib/audit");
  await audit(team, "signed_in", "Safari on Mac");
  const { q } = await import("../src/lib/db");
  const trackId = (await q.get<{ id: number }>("SELECT id FROM tracks WHERE sender_id = ?", sender))!.id;
  await audit(team, "kept", "Activity Sender Track", trackId);
  const holder = await signedIn(team);
  const mate = await signedIn(member);
  const whats = async (token: string, view: string, desk?: number) =>
    ((await (await routes.activity(token, `?view=${view}`, desk)).json()).entries as { what: string; title: string | null }[]).map((e) => `${e.what}|${e.title}`);
  const holderSees = await whats(holder, "mine");
  assert.ok(holderSees.some((w) => w.includes("Safari on Mac")), "the holder sees their own sign-in");
  const mateSees = await whats(mate, "mine", team);
  assert.ok(!mateSees.some((w) => w.includes("Safari on Mac")), "a teammate never does");
  assert.ok(mateSees.some((w) => w.includes("Activity Sender Track")), "but sees the desk's work");
  const a = await (await routes.activity(mate, "?view=all", team)).json();
  assert.equal(a.teammate, true);
  assert.ok(!JSON.stringify(a).includes("Safari on Mac"));
  const arrivals = (await (await routes.activity(mate, "?view=arrivals", team)).json()).entries as { who: { kind: string; name: string } }[];
  assert.ok(arrivals.length > 0 && arrivals.every((e) => e.who.kind === "sender" && !e.who.name.includes("@")), "a sender by display name only");
});

test("the Contacts and Activity routes never notify or push", () => {
  const root = path.join(process.cwd(), "src/app/api/v1");
  const files = ["contacts/route.ts", "contacts/messages/route.ts", "contacts/[id]/route.ts", "contacts/[id]/reply/route.ts", "contacts/[id]/notes/route.ts", "contacts/[id]/block/route.ts", "activity/route.ts"];
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), "utf8");
    assert.ok(!/push|notify|apns|webpush/i.test(src.replace(/\/\*[\s\S]*?\*\//g, "")), `${f} sends nothing out`);
  }
});

test("a teammate's Activity hides every one of the holder's personal sign-in entries, on the app and the website", async () => {
  await teamsOn();
  const team = await account("team");
  const member = await account();
  await join(team, member);
  const { audit, PERSONAL_ACTIONS, recentAudit } = await import("../src/lib/audit");
  for (const action of PERSONAL_ACTIONS) await audit(team, action, `personal-${action}`);
  const sender = await contact(team, "Desk Work");
  const { q } = await import("../src/lib/db");
  await audit(team, "kept", "desk-work", (await q.get<{ id: number }>("SELECT id FROM tracks WHERE sender_id = ?", sender))!.id);
  const site = await recentAudit(team, 500, { teammate: true });
  assert.ok(site.some((r) => r.detail === "desk-work"));
  assert.deepEqual(site.filter((r) => r.detail?.startsWith("personal-")), [], "the website's teammate view");
  const mate = await signedIn(member);
  const seen: string[] = [];
  for (let offset = 0, more = true; more; offset += 50) {
    const a = await (await routes.activity(mate, `?view=mine&offset=${offset}`, team)).json();
    seen.push(...(a.entries as { title: string | null }[]).map((e) => e.title ?? ""));
    more = a.more;
  }
  assert.ok(seen.includes("desk-work"));
  assert.deepEqual(seen.filter((t) => t.startsWith("personal-")), [], "the app's teammate view");
  const holder = (await recentAudit(team, 500)).filter((r) => r.detail?.startsWith("personal-")).length;
  assert.equal(holder, PERSONAL_ACTIONS.length, "the holder still sees all of them");
});

test("a teammate's Activity gives a detail only for tracks and senders, the same on the app and the website", async () => {
  await teamsOn();
  const { q } = await import("../src/lib/db");
  const { audit, recentAudit } = await import("../src/lib/audit");
  const team = await account("team");
  const [member, admin] = [await account(), await account()];
  await join(team, member);
  await join(team, admin, "admin");
  await q.run("UPDATE users SET totp_enabled_at = 1 WHERE id = ?", admin);
  const sender = await contact(team, "Log Sender");
  const trackId = (await q.get<{ id: number }>("SELECT id FROM tracks WHERE sender_id = ?", sender))!.id;
  for (const action of ["team_invited", "team_joined", "team_left", "team_removed"] as const) await audit(team, action, `${action}@example.test`);
  await audit(team, "team_invite_revoked", "invite 4");
  await audit(team, "team_role", "member 12 → admin");
  await audit(team, "team_callouts_on", "Lena (user 12)");
  await audit(team, "settings_updated", "link is now /elsewhere");
  await audit(team, "noted", "Log Sender");
  await audit(team, "kept", "A – Log Sender Track", trackId);

  const site = await recentAudit(team, 500, { teammate: true });
  assert.equal(site.length, 8, "every entry but the two about invites");
  assert.ok(!site.some((r) => r.action === "team_invited" || r.action === "team_invite_revoked"));
  assert.equal((await recentAudit(team, 6, { teammate: true })).length, 6, "a page is full");
  assert.deepEqual((await recentAudit(team, 6, { teammate: true, offset: 6 })).map((r) => r.id), site.slice(6).map((r) => r.id), "and the next one carries on");
  assert.equal((await recentAudit(team, 500, { teammate: true, runsDesk: true })).length, 10, "an A&R / Admin gets those too");
  assert.deepEqual(site.filter((r) => r.detail).map((r) => [r.action, r.detail]), [["kept", "A – Log Sender Track"], ["noted", "Log Sender"]]);
  for (const who of [member, admin]) {
    const { entries } = await (await routes.activity(await signedIn(who), "?view=mine", team)).json();
    const titles = (entries as { title: string | null }[]).map((e) => e.title).filter(Boolean);
    const said = (entries as { what: string }[]).map((e) => e.what);
    for (const label of ["Invited someone to the team", "Cancelled an invite"]) assert.equal(said.includes(label), who === admin, label);
    assert.ok(said.includes("Someone joined the team") && !said.some((w) => w.endsWith(":")), "no label ends in a colon");
    assert.deepEqual(titles, ["A – Log Sender Track", "Log Sender"]);
  }
  const holder = await recentAudit(team, 500);
  assert.equal(holder.filter((r) => r.detail).length, 10, "the holder still sees every detail");
});

test("an Activity label keeps its colon or \"to\" only when a detail follows it", async () => {
  const { AUDIT_LABELS, auditWhat } = await import("../src/lib/audit");
  assert.equal(auditWhat({ action: "team_invited", detail: "ama@example.test (member)" }), "Invited to the team:");
  assert.equal(auditWhat({ action: "team_invited", detail: "" }), "Invited to the team");
  assert.equal(auditWhat({ action: "team_invited", detail: null }), "Invited someone to the team", "left out for a teammate");
  assert.equal(auditWhat({ action: "team_invite_revoked", detail: "invite 4" }), "Cancelled an invite to");
  assert.equal(auditWhat({ action: "team_invite_revoked", detail: null }), "Cancelled an invite");
  assert.equal(auditWhat({ action: "settings_updated", detail: null }), "Changed name or link");
  for (const action of Object.keys(AUDIT_LABELS) as (keyof typeof AUDIT_LABELS)[]) assert.doesNotMatch(auditWhat({ action, detail: null }), /:\s*$/, action);
});

test("the website's Contacts and Activity reads keep their columns and stay on the desk", async () => {
  const mine = await account();
  const other = await account();
  const s = await contact(mine, "Site Shape");
  await contact(other, "Other Desk");
  const { logEvent } = await import("../src/lib/db");
  await logEvent({ user_id: mine, sender_id: s, track_id: null, type: "note", detail: "desk note" });
  await logEvent({ user_id: mine, sender_id: s, track_id: null, type: "submitted", detail: "" });
  const { contactRows, contactMessages, latestTrackBySender } = await import("../src/lib/contacts-list");
  const { deskEvents } = await import("../src/lib/activity-log");
  const desk = { id: mine, actor_id: mine, role: "owner" as const };
  const rows = await contactRows(desk, { limit: 100 });
  assert.deepEqual(rows.map((r) => r.name), ["Site Shape"], "this desk's people only");
  assert.deepEqual(Object.keys(rows[0]).sort(), [
    "blocked_at", "downloaded", "email", "id", "kept", "last_at", "last_message", "last_message_kind", "name", "sent",
    "total_engaged", "total_people", "total_sent", "verified_at",
  ]);
  const msgs = await contactMessages(desk, "all");
  assert.ok(msgs.length > 0 && msgs.every((m) => m.name === "Site Shape"));
  assert.deepEqual(Object.keys(msgs[0]).sort(), ["at", "collection", "id", "kind", "name", "sender_id", "text", "title", "track_id"]);
  const latest = await latestTrackBySender(desk, [s]);
  assert.deepEqual(Object.keys(latest.get(s)!).sort(), ["collection", "created_at", "sender_id", "title"]);
  const events = await deskEvents(mine, null, { limit: 50 });
  assert.ok(events.length > 0 && events.every((e) => e.type !== "note"), "Everything leaves notes out, as before");
  assert.deepEqual(Object.keys(events[0]).sort(), ["actor_id", "actor_name", "created_at", "detail", "id", "sender_id", "sender_name", "track_deleted", "track_id", "track_title", "type"]);
  assert.equal((await deskEvents(other, null, { limit: 50 })).length, 0, "another desk's log is its own");
});

test("a message has the same id in Messages and on the contact's page", async () => {
  const owner = await account();
  const s = await contact(owner, "Same Id");
  const token = await signedIn(owner);
  await routes.reply(token, String(s), undefined, "Thanks for this one.");
  const listed = ((await (await routes.messages(token)).json()).messages as { id: string; contactId: number }[]).filter((m) => m.contactId === s);
  const page = (await (await routes.one(token, String(s))).json()).conversation as { id: string; kind: string }[];
  assert.equal(listed.length, 2, "their message and the reply");
  assert.ok(page.some((l) => l.kind === "you" && "track" in l && l.track === null), "a general email stays on the contact");
  for (const m of listed) assert.ok(page.some((l) => l.id === m.id), `${m.id} is on the page`);
  assert.equal(new Set(page.map((l) => l.id)).size, page.length, "ids are unique");
});

test("a Member's reply waiting on the approver says awaiting_approval", async () => {
  await teamsOn();
  const team = await account("team");
  const member = await account();
  await join(team, member);
  const { q } = await import("../src/lib/db");
  await q.run("UPDATE users SET reply_approval = 1, reply_approver_id = ? WHERE id = ?", team, team);
  const s = await contact(team, "Held Reply");
  const token = await signedIn(member);
  assert.equal((await (await routes.reply(token, String(s), team)).json()).status, "awaiting_approval");
});

test("Activity says You for the viewer's own entries, names teammates, and names a blocked sender, never their email", async () => {
  await teamsOn();
  const team = await account("team");
  const member = await account();
  await join(team, member, "admin");
  // Admin powers need two-step sign-in on the admin's own login (roleOn).
  const { q, now } = await import("../src/lib/db");
  await q.run("UPDATE users SET totp_enabled_at = ? WHERE id = ?", now(), member);
  const s = await contact(team, "Blocked Name");
  const holder = await signedIn(team);
  const mate = await signedIn(member);
  const blocked = await routes.block(mate, String(s), team);
  assert.equal(blocked.status, 200, await blocked.clone().text());
  type Entry = { what: string; title: string | null; contactId: number | null; who: { kind: string; name: string } };
  const view = async (token: string, v: string, desk?: number) => (await (await routes.activity(token, `?view=${v}`, desk)).json()).entries as Entry[];
  const mateArrivals = (await view(mate, "arrivals", team)).find((e) => e.what === "Blocked a sender")!;
  assert.deepEqual(mateArrivals.who, { kind: "you", name: "You" }, "the teammate's own block");
  assert.equal(mateArrivals.title, "Blocked Name");
  assert.equal(mateArrivals.contactId, s);
  assert.ok(!JSON.stringify(await view(mate, "arrivals", team)).includes("@send.io"), "no sender email");
  const holderSees = (await view(holder, "arrivals")).find((e) => e.what === "Blocked a sender")!;
  assert.equal(holderSees.who.kind, "teammate", "the holder sees the teammate by name");
  const mine = (await view(mate, "mine", team)).find((e) => e.title === "Blocked Name")!;
  assert.deepEqual(mine.who, { kind: "you", name: "You" });
});

test("Activity names who a reply went to, only on the desk that replied, never by address", async () => {
  await teamsOn();
  const { q, logEvent } = await import("../src/lib/db");
  const team = await account("team");
  const member = await account();
  await join(team, member);
  const outsider = await account("team");
  const reply = (desk: number, sender: number, text: string) => logEvent({ user_id: desk, actor_id: desk, sender_id: sender, track_id: null, type: "reply", detail: text });
  await reply(team, await contact(team, "Esi Quaye"), "private words");
  for (const name of ["", "esi@quaye.test"]) {
    const s = await contact(team, "x");
    await q.run("UPDATE senders SET name = ? WHERE id = ?", name, s);
    await reply(team, s, "private words");
  }
  await reply(outsider, await contact(outsider, "Someone Else"), "private words");

  const replies = async (token: string, desk?: number) => {
    const body = await (await routes.activity(token, "?view=all", desk)).json();
    assert.ok(!JSON.stringify(body).includes("@"), "no address");
    assert.ok(!JSON.stringify(body).includes("private words"), "never the reply's text");
    return (body.entries as { what: string; title: string | null }[]).filter((e) => e.what === "Replied").map((e) => e.title);
  };
  const { EVENT_LABELS } = await import("../src/lib/activity-log");
  assert.equal(EVENT_LABELS.reply, "Replied");
  assert.deepEqual(await replies(await signedIn(team)), [null, null, "Esi Quaye"], "newest first");
  assert.deepEqual(await replies(await signedIn(member), team), [null, null, "Esi Quaye"], "a teammate on that desk");
  assert.deepEqual(await replies(await signedIn(outsider)), ["Someone Else"], "another desk sees only its own");
});

test("a teammate's Activity shows team and settings entries without their detail: no address ever reaches them", async () => {
  await teamsOn();
  const team = await account("team");
  const member = await account();
  await join(team, member);
  const { audit } = await import("../src/lib/audit");
  await audit(team, "team_invited", "guest@invite.test (member)");
  await audit(team, "settings_updated", "email changed to new@holder.test");
  const sender = await contact(team, "Named Sender");
  const owner = await signedIn(team);
  await routes.block(owner, String(sender));
  const mate = await signedIn(member);
  const body = JSON.stringify(await (await routes.activity(mate, "?view=mine", team)).json());
  assert.ok(!body.includes("invite.test") && !body.includes("holder.test"), "no address");
  const titles = ((await (await routes.activity(mate, "?view=mine", team)).json()).entries as { title: string | null }[]).map((e) => e.title ?? "");
  assert.ok(titles.every((t) => !t.includes("@")), "no @ in any title");
  assert.ok(titles.includes("Named Sender"), "a sender's display name still shows");
  const holderBody = JSON.stringify(await (await routes.activity(owner, "?view=mine")).json());
  assert.ok(holderBody.includes("guest@invite.test"), "the holder still sees their own detail");
});

test("replies and notes stop at the app's hourly limit with 429; an empty reply spends nothing", async () => {
  const owner = await account();
  const s = await contact(owner, "Rate Limited");
  const token = await signedIn(owner);
  for (let i = 0; i < 5; i++) assert.equal((await (await routes.reply(token, String(s), undefined, "   ")).json()).status, "refused");
  const statuses: string[] = [];
  for (let i = 0; i < 30; i++) statuses.push((await (await routes.reply(token, String(s), undefined, `Reply number ${i}`)).json()).status);
  assert.equal(statuses.filter((x) => x === "sent").length, 8, "the per-sender daily limit from sendReply");
  assert.ok(statuses.slice(8).every((x) => x === "refused"));
  assert.equal((await routes.reply(token, String(s), undefined, "One too many")).status, 429, "the app's hourly limit");
  for (let i = 0; i < 60; i++) assert.equal((await routes.note(token, String(s), undefined, `Note ${i}`)).status, 200);
  assert.equal((await routes.note(token, String(s), undefined, "Note too many")).status, 429);
});

test("a desk header naming a desk the person isn't on gets 409 or 400, never their own desk's contacts", async () => {
  await teamsOn();
  const team = await account("team");
  const stranger = await account();
  await contact(stranger, "Own Desk Sender");
  const token = await signedIn(stranger);
  for (const call of [() => routes.list(token, "", team), () => routes.search(token, { q: "Own" }, team), () => routes.messages(token, "", team), () => routes.activity(token, "", team)]) {
    const r = await call();
    assert.equal(r.status, 409);
    assert.ok(!(await r.text()).includes("Own Desk Sender"));
  }
  const bad = await run(async () => (await import("../src/app/api/v1/contacts/route")).GET(new Request("http://localhost/api/v1/contacts", { headers: { authorization: `Bearer ${token}`, "x-floortest-desk": "abc" } })));
  assert.equal(bad.status, 400);
  assert.ok(!(await bad.text()).includes("Own Desk Sender"));
});

test("a track conversation joins only the sender's original message and shared replies to that submission", async () => {
  const { q, now } = await import("../src/lib/db");
  const owner = await account();
  const sender = await contact(owner, "Aster", "First\nmix");
  const other = await contact(owner, "Other");
  const token = await signedIn(owner);
  const track = (await q.get<{ id: number; title: string }>("SELECT id, title FROM tracks WHERE sender_id = ?", sender))!;
  await q.run(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key, message) VALUES (?, ?, ?, ?, 'A', 'b.wav', 'audio/wav', 1, ?, ?, 'Another mix')",
    owner, sender, "mix-" + owner, track.title, now(), "audio/other-" + owner,
  );
  for (const type of ["reply", "note"]) {
    await q.run("INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      owner, sender, track.id, type, type === "reply" ? "Shared feedback" : "Private", now() + 100);
  }
  const read = (id: number, value: string) => routes.one(token, String(id), undefined, "?conversationTrack=" + value);
  const result = await read(sender, String(track.id));
  assert.equal(result.status, 200);
  const page = await result.json();
  assert.equal(page.tracks.length, 1);
  assert.equal(page.tracks[0].id, track.id);
  assert.deepEqual(page.conversation.map((line: { text: string }) => line.text), ["First\nmix", "Shared feedback"]);
  for (const line of page.conversation) assert.deepEqual(line.track, track);
  assert.equal((await read(other, String(track.id))).status, 404);
  assert.equal((await read(sender, "01")).status, 404);
});

test("a conversation is found only for this contact's own submission on this desk, a deleted one included", async () => {
  const { q, now } = await import("../src/lib/db");
  const owner = await account();
  const elsewhere = await account();
  const sender = await contact(owner, "Birch");
  const neighbour = await contact(owner, "Neighbour");
  const foreign = await contact(elsewhere, "Foreign");
  const token = await signedIn(owner);
  const trackOf = async (s: number) => (await q.get<{ id: number }>("SELECT id FROM tracks WHERE sender_id = ? AND project_track_id IS NULL", s))!.id;
  const read = (value: string | number, more = "") => routes.one(token, String(sender), undefined, `?conversationTrack=${value}${more}`);

  const source = (await q.get<{ id: number }>(
    "INSERT INTO library_tracks (user_id, title, artist, genre, file_key, original_name, mime, size, created_at) VALUES (?, 'P', 'A', '', ?, 'p.wav', 'audio/wav', 1, ?) RETURNING id", owner, `audio/p-${owner}`, now(),
  ))!.id;
  const copy = (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, project_track_id, token, title, artist, original_name, mime, size, created_at, file_key) VALUES (?, ?, ?, ?, 'P', 'A', 'p.wav', 'audio/wav', 1, ?, ?) RETURNING id",
    owner, sender, source, `copy-${owner}`, now(), `audio/copy-${owner}`,
  ))!.id;

  const missing = await answer(await read(99999999));
  assert.equal(missing.status, 404);
  for (const value of [await trackOf(foreign), await trackOf(neighbour), copy, "", "0", "-1", "1.5", "abc", "1234567890123"]) assert.deepEqual(await answer(await read(value)), missing, `conversationTrack=${value}`);
  const own = await trackOf(sender);
  assert.deepEqual(await answer(await read(own, "&tracksOffset=50")), missing);

  await q.run("UPDATE tracks SET deleted_at = ? WHERE id = ?", now(), own);
  const page = await (await read(own)).json();
  assert.deepEqual([page.tracks.map((t: { id: number; deleted: boolean }) => [t.id, t.deleted]), page.conversation.length, page.olderMessages], [[[own, true]], 1, false]);
});

test("a reply filed against another sender's track names no track, on the page or in either conversation", async () => {
  const { q, now } = await import("../src/lib/db");
  const { contactHistory } = await import("../src/lib/contact");
  const owner = await account();
  const sender = await contact(owner, "Cedar");
  const neighbour = await contact(owner, "Hazel");
  const token = await signedIn(owner);
  const theirs = (await q.get<{ id: number }>("SELECT id FROM tracks WHERE sender_id = ?", neighbour))!.id;
  const own = (await q.get<{ id: number }>("SELECT id FROM tracks WHERE sender_id = ?", sender))!.id;
  await q.run("INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) VALUES (?, ?, ?, 'reply', 'Crossed', ?)", owner, sender, theirs, now() + 10);
  const page = await (await routes.one(token, String(sender))).json();
  assert.equal(page.conversation.find((l: { text: string }) => l.text === "Crossed").track, null);
  const line = (await contactHistory(owner, owner, sender, 50)).thread.find((m) => m.text === "Crossed")!;
  assert.deepEqual([line.track, line.trackId], [null, null]);
  for (const [who, on] of [[sender, own], [neighbour, theirs]]) assert.ok(!(await (await routes.one(token, String(who), undefined, `?conversationTrack=${on}`)).text()).includes("Crossed"));
});

test("a teammate reads a conversation while on the team, and not once removed", async () => {
  await teamsOn();
  const { q } = await import("../src/lib/db");
  const team = await account("team");
  const member = await account();
  await join(team, member);
  const sender = await contact(team, "Rowan", "For the team");
  const track = (await q.get<{ id: number }>("SELECT id FROM tracks WHERE sender_id = ?", sender))!.id;
  const token = await signedIn(member);
  const read = () => routes.one(token, String(sender), team, `?conversationTrack=${track}`);
  assert.equal((await read()).status, 200);
  await q.run("DELETE FROM account_members WHERE account_id = ? AND user_id = ?", team, member);
  const after = await read();
  assert.equal(after.status, 409);
  assert.ok(!(await after.text()).includes("For the team"));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Working on a team's desk from the app (boards #472/#471, PR 1): the desk header is checked fresh against team
// membership on every request, a desk the person can't open gets one answer and never falls back to their own desk,
// person-only routes ignore the header, and every app route says which kind it is.
process.env.DATA_DIR = testDataDir("ft-api-v1-desk-");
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
    `desk${n}@example.test`, `Desk ${n}`, `deskacct${n}`, plan, t, t,
  ))!.id);
}

async function teamsOn() {
  const { q, now } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
}

async function join(team: number, person: number, role: "member" | "admin" = "member", at?: number) {
  const { q, now } = await import("../src/lib/db");
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", team, person, role, at ?? now());
}

async function track(desk: number, title: string) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", desk, `s${desk}-${Math.random()}@send.io`, t))!.id;
  return (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key) VALUES (?, ?, ?, ?, 'A', 't.wav', 'audio/wav', 1, ?, ?) RETURNING id",
    desk, sender, `tok-${desk}-${Math.random()}`, title, t, `audio/${desk}-${Math.random()}.wav`,
  ))!.id;
}

const req = (token: string | null, route: string, { desk, body, method }: { desk?: string | number; body?: unknown; method?: string } = {}) =>
  new Request(`http://localhost${route}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(desk !== undefined ? { "x-floortest-desk": String(desk) } : {}),
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.71", fn, { dropAfter: true })).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", { body: { tick: true, hash: state.hash } })));
  return accessToken;
}

const queue = async (token: string, desk?: string | number) => run(async () => (await import("../src/app/api/v1/queue/route")).GET(req(token, "/api/v1/queue", { desk })));
const search = async (token: string, q: string, desk?: number) =>
  run(async () => (await import("../src/app/api/v1/search/route")).GET(req(token, `/api/v1/search?q=${encodeURIComponent(q)}`, { desk })));
const decide = async (token: string, id: number, desk?: number) =>
  run(async () => (await import("../src/app/api/v1/tracks/[id]/decision/route")).POST(req(token, `/api/v1/tracks/${id}/decision`, { desk, body: { decision: "kept" } }), { params: Promise.resolve({ id: String(id) }) } as never));

const GONE = { error: "You're no longer on that desk.", deskGone: true };

test("no header works the person's own desk; a member's header opens the team's desk, and its tracks only", async () => {
  await teamsOn();
  const team = await account("team");
  const other = await account("team");
  const member = await account();
  await join(team, member);
  const own = await track(member, "Mine Only");
  const theirs = await track(team, "Team Track");
  const elsewhere = await track(other, "Other Team");
  const token = await signedIn(member);
  const ids = async (r: Response) => ((await r.json()).tracks as { id: number }[]).map((t) => t.id);
  const mine = await ids(await queue(token));
  assert.ok(mine.includes(own) && !mine.includes(theirs));
  const onTeam = await queue(token, team);
  assert.equal(onTeam.status, 200);
  const teamIds = await ids(onTeam);
  assert.ok(teamIds.includes(theirs), "the team's track");
  assert.ok(!teamIds.includes(own) && !teamIds.includes(elsewhere), "not their own, not another team's");
  // Search stays on the resolved desk.
  const found = JSON.stringify(await (await search(token, "Track", team)).json());
  assert.ok(found.includes("Team Track") && !found.includes("Other Team") && !found.includes("Mine Only"));
  // Another team's track id through this team's header: the same 404 as a missing one.
  assert.equal((await decide(token, elsewhere, team)).status, 404);
});

test("a desk the person can't open gets one answer, never their own desk; a malformed header is 400", async () => {
  await teamsOn();
  const team = await account("team");
  const stranger = await account();
  const token = await signedIn(stranger);
  const notMine = await queue(token, team);
  assert.equal(notMine.status, 409);
  assert.deepEqual(await notMine.json(), GONE);
  const missing = await queue(token, 987654321);
  assert.equal(missing.status, 409);
  assert.deepEqual(await missing.json(), GONE, "the same answer whether or not the desk exists");
  assert.equal((await queue(token, "12abc")).status, 400);
  assert.equal((await queue(token, "-3")).status, 400);
  assert.equal((await queue(token, "")).status, 400, "an empty header is a client bug, never the own desk");
  assert.equal((await queue(token, `${team}, ${team}`)).status, 400, "a doubled header");
  // A change named for a desk they can't open doesn't land on their own desk either.
  const own = await track(stranger, "Own");
  assert.equal((await decide(token, own, team)).status, 409);
  const { q } = await import("../src/lib/db");
  assert.equal((await q.get<{ d: string | null }>("SELECT decision AS d FROM tracks WHERE id = ?", own))?.d ?? null, null);
});

test("removed mid-session, a paused seat, or teams switched off: the next request is refused", async () => {
  const { q, now } = await import("../src/lib/db");
  await teamsOn();
  const team = await account("pro"); // Pro: two seats, the owner and one member.
  const first = await account();
  const second = await account();
  await join(team, first, "member", now() - 1000);
  await join(team, second, "member", now());
  const a = await signedIn(first);
  const b = await signedIn(second);
  assert.equal((await queue(a, team)).status, 200);
  assert.deepEqual(await (await queue(b, team)).json(), GONE, "over the seats, the later joiner is paused");
  await q.run("DELETE FROM account_members WHERE account_id = ? AND user_id = ?", team, first);
  assert.deepEqual(await (await queue(a, team)).json(), GONE, "removed: refused on the very next request");
  const team2 = await account("team");
  await join(team2, first);
  assert.equal((await queue(a, team2)).status, 200);
  await q.run("UPDATE switches SET on_ = 0 WHERE key = 'teams'");
  assert.deepEqual(await (await queue(a, team2)).json(), GONE, "teams off");
  await teamsOn();
  await q.run("UPDATE users SET suspended_at = ? WHERE id = ?", now(), team2);
  assert.deepEqual(await (await queue(a, team2)).json(), GONE, "the team account suspended");
});

test("refusals are capped: past 60 an hour, it waits", async () => {
  await teamsOn();
  const team = await account("team");
  const stranger = await account();
  const token = await signedIn(stranger);
  for (let i = 0; i < 60; i++) assert.equal((await queue(token, team)).status, 409);
  assert.equal((await queue(token, team)).status, 429);
});

test("roles: a member gets the website's refusals on admin and owner routes", async () => {
  await teamsOn();
  const team = await account("team");
  const member = await account();
  await join(team, member);
  const token = await signedIn(member);
  const gs = await run(async () => (await import("../src/app/api/v1/getting-started/route")).GET(req(token, "/api/v1/getting-started", { desk: team })));
  assert.equal(gs.status, 403);
  const clear = await run(async () => (await import("../src/app/api/v1/prepare/clear/route")).POST(req(token, "/api/v1/prepare/clear", { desk: team, body: {} })));
  assert.equal(clear.status, 403);
  const pause = await run(async () => (await import("../src/app/api/v1/settings/pause/route")).POST(req(token, "/api/v1/settings/pause", { desk: team, body: {} })));
  assert.equal(pause.status, 403);
  const links = await run(async () => (await import("../src/app/api/v1/music-links/route")).GET(req(token, "/api/v1/music-links", { desk: team })));
  assert.ok([403, 404].includes(links.status), "share links stay the account owner's");
  // Their own desk still works as before.
  assert.equal((await run(async () => (await import("../src/app/api/v1/getting-started/route")).GET(req(token, "/api/v1/getting-started")))).status, 200);
});

test("person-only routes ignore the header: profile writes and me's own fields are the person's, never the team's", async () => {
  const { q } = await import("../src/lib/db");
  await teamsOn();
  const team = await account("team");
  const member = await account();
  await join(team, member);
  const token = await signedIn(member);
  const teamName = (await q.get<{ name: string }>("SELECT name FROM users WHERE id = ?", team))!.name;
  const saved = await run(async () => (await import("../src/app/api/v1/settings/profile/route")).POST(req(token, "/api/v1/settings/profile", { desk: team, body: { firstName: "Mo", lastName: "Member", name: "Mo Member" } })));
  assert.equal(saved.status, 200);
  assert.equal((await q.get<{ name: string }>("SELECT name FROM users WHERE id = ?", member))!.name, "Mo Member");
  assert.equal((await q.get<{ name: string }>("SELECT name FROM users WHERE id = ?", team))!.name, teamName, "the team account is untouched");
  const me = await (await run(async () => (await import("../src/app/api/v1/me/route")).GET(req(token, "/api/v1/me", { desk: team })))).json();
  assert.equal(me.id, member);
  assert.equal(me.email, (await q.get<{ email: string }>("SELECT email FROM users WHERE id = ?", member))!.email, "the person's own email");
  assert.equal(me.desk.id, team);
  assert.equal(me.desk.role, "member");
  assert.ok(!JSON.stringify(me.desk).includes("@"), "nothing of the owner's email");
  assert.deepEqual(Object.keys(me.desk).sort(), ["firstName", "full", "handle", "id", "limit", "name", "planName", "role", "used"]);
  assert.equal(me.desk.firstName, null, "none given yet");
  assert.equal(me.firstName, "Mo", "the person's own stays theirs");
  await q.run("UPDATE users SET first_name = 'Tess' WHERE id = ?", team);
  const named = await (await run(async () => (await import("../src/app/api/v1/me/route")).GET(req(token, "/api/v1/me", { desk: team })))).json();
  assert.deepEqual([named.desk.firstName, named.firstName], ["Tess", "Mo"]);
  const plain = await (await run(async () => (await import("../src/app/api/v1/me/route")).GET(req(token, "/api/v1/me")))).json();
  assert.equal(plain.desk, undefined, "no desk block on their own desk");
});

test("a change on a team desk is logged on the desk with the person acting, and once a day in their own log", async () => {
  const { q } = await import("../src/lib/db");
  await teamsOn();
  const team = await account("team");
  const member = await account();
  await join(team, member);
  const token = await signedIn(member);
  const t1 = await track(team, "One");
  const t2 = await track(team, "Two");
  assert.equal((await decide(token, t1, team)).status, 200);
  assert.equal((await decide(token, t2, team)).status, 200);
  const notes = await q.all<{ detail: string }>("SELECT detail FROM account_log WHERE user_id = ? AND action = 'app_team_desk'", member);
  assert.deepEqual(notes.map((n) => n.detail), [String(team)], "once a day, only the desk id");
});

test("every app route says which kind it is: no route reads the sign-in without the desk or person rule", () => {
  const root = path.join(process.cwd(), "src/app/api/v1");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "route.ts") files.push(p);
    }
  };
  walk(root);
  // Routes that use the session in their own way: sign-in and refresh, sign-out, Terms, account deletion.
  const ownWay = new Set(["auth/logout", "auth/refresh", "terms", "me/delete"]);
  // Routes with no session at all.
  const open = new Set(["auth/code", "auth/code/verify", "auth/invite/check", "auth/login", "auth/signup", "auth/verify", "waitlist"]);
  const kinds = /\b(appDesk|appPerson|settingsUser|deskSettingsUser|projectWriter)\(/;
  for (const f of files) {
    const route = path.relative(root, path.dirname(f));
    const src = fs.readFileSync(f, "utf8");
    assert.ok(!/\bappUserAgreed\(/.test(src), `${route} must use appDesk or appPerson`);
    if (ownWay.has(route) || open.has(route)) continue;
    assert.ok(!/\bappUser\(/.test(src), `${route} must use appDesk or appPerson`);
    assert.ok(kinds.test(src), `${route} must say whether it's a desk or person route`);
  }
});

test("person routes never act on a team desk, desk settings always do: a fixed list, and every settings route is on it", () => {
  const root = path.join(process.cwd(), "src/app/api/v1");
  const read = (route: string) => fs.readFileSync(path.join(root, route, "route.ts"), "utf8");
  const deskRule = /\b(appDesk|deskSettingsUser)\(/;
  // The person's own account: the X-FloorTest-Desk header must not change who these act on.
  const person = [
    "me/delete", "auth/logout", "terms", "desks", "sends", "sends/complete", "receivers/[handle]", "link-shared",
    "settings/profile", "settings/notifications", "settings/emails", "settings/emails/[id]",
  ];
  // The desk's own settings (its link, pausing it, blocked senders, its page): owner or A&R / Admin, as on the website.
  const desk = ["settings/receiving", "settings/receiving/unblock", "settings/pause", "settings/resume", "settings/link-page", "settings/link-image"];
  const settings: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "route.ts") settings.push(path.relative(root, path.dirname(p)));
    }
  };
  walk(path.join(root, "settings"));
  const security = settings.filter((r) => r.startsWith("settings/security"));
  assert.ok(security.length >= 7, "the security routes are found");
  for (const route of [...person, ...security]) assert.ok(!deskRule.test(read(route)), `${route} is a person route: no appDesk or deskSettingsUser`);
  for (const route of desk) assert.ok(deskRule.test(read(route)), `${route} is a desk setting: appDesk or deskSettingsUser`);
  // A new settings route fails here until someone puts it in one list or the other.
  for (const route of settings) assert.ok(person.includes(route) || desk.includes(route) || security.includes(route), `${route} is on neither list`);
});

test("the desk's link page: an admin changes the team's page, a member is refused, profile stays the person's", async () => {
  const { q } = await import("../src/lib/db");
  await teamsOn();
  const team = await account("team");
  const admin = await account();
  const member = await account();
  await join(team, admin, "admin");
  await join(team, member, "member");
  await q.run("UPDATE users SET totp_enabled_at = ? WHERE id = ?", Date.now(), admin);
  const route = await import("../src/app/api/v1/settings/link-page/route");
  const m = await signedIn(member);
  const refused = await run(async () => route.POST(req(m, "/api/v1/settings/link-page", { desk: team, body: { roleLine: "Hijack" } })));
  assert.equal(refused.status, 403);
  assert.notEqual((await q.get<{ r: string | null }>("SELECT role_line AS r FROM users WHERE id = ?", team))?.r, "Hijack");
  const ad = await signedIn(admin);
  const ok = await run(async () => route.POST(req(ad, "/api/v1/settings/link-page", { desk: team, body: { roleLine: "Label line" } })));
  assert.equal(ok.status, 200);
  assert.equal((await q.get<{ r: string | null }>("SELECT role_line AS r FROM users WHERE id = ?", team))?.r, "Label line");
  const line = await q.get<{ actor_id: number | null }>("SELECT actor_id FROM account_log WHERE user_id = ? AND action = 'page_updated' ORDER BY id DESC LIMIT 1", team);
  assert.equal(line?.actor_id, admin, "the desk's log names the admin who changed it");
  assert.notEqual((await q.get<{ r: string | null }>("SELECT role_line AS r FROM users WHERE id = ?", admin))?.r, "Label line", "not the admin's own page");
  // Their own desk: their own page, never the team's.
  const own = await run(async () => route.POST(req(m, "/api/v1/settings/link-page", { body: { roleLine: "Mine" } })));
  assert.equal(own.status, 200);
  assert.equal((await q.get<{ r: string | null }>("SELECT role_line AS r FROM users WHERE id = ?", member))?.r, "Mine");
  assert.notEqual((await q.get<{ r: string | null }>("SELECT role_line AS r FROM users WHERE id = ?", team))?.r, "Mine");
});

test("desk-scoped rate limits count per person: one teammate can't use up another's", async () => {
  await teamsOn();
  const team = await account("team");
  const a = await account();
  const b = await account();
  await join(team, a);
  await join(team, b);
  const ta = await signedIn(a);
  const tb = await signedIn(b);
  const t = await track(team, "Shared");
  for (let i = 0; i < 600; i++) await decide(ta, t, team);
  assert.equal((await decide(ta, t, team)).status, 429, "a is capped");
  assert.equal((await decide(tb, t, team)).status, 200, "b still has their own limit");
});

test("an audit line written outside any request (cron, scripts) still saves, with no actor", async () => {
  const { q } = await import("../src/lib/db");
  const { audit } = await import("../src/lib/audit");
  const desk = await account();
  await audit(desk, "page_updated", "from a job");
  const line = await q.get<{ actor_id: number | null }>("SELECT actor_id FROM account_log WHERE user_id = ? AND detail = 'from a job'", desk);
  assert.ok(line, "saved");
  assert.equal(line?.actor_id ?? null, null);
});

test("a member without the callouts tick, and an admin without two-step, get the website's refusals", async () => {
  const { q } = await import("../src/lib/db");
  await teamsOn();
  const team = await account("team");
  const member = await account();
  const admin = await account();
  await join(team, member);
  await join(team, admin, "admin"); // no two-step sign-in: works as a member
  const m = await signedIn(member);
  const create = await run(async () => (await import("../src/app/api/v1/collections/route")).POST(req(m, "/api/v1/collections", { desk: team, body: { name: "Nope" } })));
  assert.equal(create.status, 403);
  assert.equal((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM collections WHERE user_id = ?", team))?.n, 0);
  const a = await signedIn(admin);
  const page = await run(async () => (await import("../src/app/api/v1/settings/link-page/route")).POST(req(a, "/api/v1/settings/link-page", { desk: team, body: { roleLine: "x" } })));
  assert.equal(page.status, 403, "admin powers need two-step");
});

test("an audit line names the person only for the desk appDesk checked in that request", async () => {
  const { q } = await import("../src/lib/db");
  await teamsOn();
  const victim = await account();
  const caller = await account();
  const token = await signedIn(caller);
  // A person-only route with a header naming someone else's account: whatever it logs is never stamped with the caller.
  await run(async () => (await import("../src/app/api/v1/settings/profile/route")).POST(req(token, "/api/v1/settings/profile", { desk: victim, body: { firstName: "C", lastName: "D", name: "Caller Two" } })));
  const stamped = await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM account_log WHERE user_id = ? AND actor_id = ?", victim, caller);
  assert.equal(stamped?.n, 0);
});

test("rate-limit keys: the own desk keeps its old key, a team desk keys on desk and person", async () => {
  const { rateKey } = await import("../src/lib/app-desk");
  assert.equal(rateKey({ id: 7, actor_id: 7 }), "7");
  assert.equal(rateKey({ id: 9, actor_id: 7 }), "9:7");
});

test("Played out on a team desk: a member gets the website's refusal on the list and on None this weekend", async () => {
  const { q } = await import("../src/lib/db");
  await teamsOn();
  const team = await account("team");
  const member = await account();
  await join(team, member);
  await q.run("UPDATE users SET tools = 'played_out' WHERE id = ?", team);
  const m = await signedIn(member);
  const list = await run(async () => (await import("../src/app/api/v1/played-out/route")).GET(req(m, "/api/v1/played-out", { desk: team })));
  assert.equal(list.status, 403);
  assert.deepEqual(await list.json(), { error: "Played out isn't available on this account." });
  const none = await run(async () => (await import("../src/app/api/v1/played-out/none/route")).POST(req(m, "/api/v1/played-out/none", { desk: team, body: {} })));
  assert.equal(none.status, 403);
  const batch = await run(async () => (await import("../src/app/api/v1/played-out/route")).POST(req(m, "/api/v1/played-out", { desk: team, body: { trackIds: [1] } })));
  assert.equal(batch.status, 403);
  assert.deepEqual(await batch.json(), { error: "Played out isn't available on this account." });
  // A desk the person isn't on: the one desk-gone answer, before any Played out check.
  const stranger = await account();
  const s = await signedIn(stranger);
  assert.equal((await run(async () => (await import("../src/app/api/v1/played-out/route")).GET(req(s, "/api/v1/played-out", { desk: team })))).status, 409);
});

test("Played out on a team desk: an A&R / Admin lists the team's tracks and marks them on the team desk, not their own", async () => {
  const { q, now } = await import("../src/lib/db");
  await teamsOn();
  const team = await account("team");
  const admin = await account();
  await join(team, admin, "admin");
  // An admin acts as one only with two-step sign-in, as on the website.
  await q.run("UPDATE users SET totp_enabled_at = ? WHERE id = ?", Date.now(), admin);
  await q.run("UPDATE users SET tools = 'played_out' WHERE id IN (?, ?)", team, admin);
  const teamTrack = await track(team, "Team Keeper");
  const ownTrack = await track(admin, "Own Keeper");
  await q.run("UPDATE tracks SET decision = 'kept', decided_at = ?, sets_ok = 1 WHERE id IN (?, ?)", now(), teamTrack, ownTrack);
  const a = await signedIn(admin);
  const listed = await (await run(async () => (await import("../src/app/api/v1/played-out/route")).GET(req(a, "/api/v1/played-out", { desk: team })))).json();
  assert.deepEqual(listed.tracks.map((t: { id: number }) => t.id), [teamTrack]);
  const route = await import("../src/app/api/v1/played-out/route");
  const mine = await (await run(async () => route.POST(req(a, "/api/v1/played-out", { desk: team, body: { trackIds: [ownTrack] } })))).json();
  assert.deepEqual(mine, { done: [], failed: [{ id: ownTrack, reason: "not_found" }] });
  const theirs = await (await run(async () => route.POST(req(a, "/api/v1/played-out", { desk: team, body: { trackIds: [teamTrack] } })))).json();
  assert.deepEqual(theirs, { done: [teamTrack], failed: [] });
  assert.ok((await q.get<{ p: number | null }>("SELECT played_out_at AS p FROM tracks WHERE id = ?", teamTrack))?.p);
  assert.equal((await q.get<{ p: number | null }>("SELECT played_out_at AS p FROM tracks WHERE id = ?", ownTrack))?.p ?? null, null);
});

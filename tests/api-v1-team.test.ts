import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's Team screen, Phase A (board #534, team-routes-v1.md): the website's rules through the app, step-up on
// raising a role and removing someone else, 404 for another desk's ids and when teams are off, exactly these fields.
process.env.DATA_DIR = testDataDir("ft-api-v1-team-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

const PASSWORD = "team-route-test-password-1";
let serial = 0;
type Person = { id: number; token: string; secret: string | null };

const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.81", fn, { dropAfter: true })).answer as Response;
const req = (token: string, route: string, method = "GET", { desk, body }: { desk?: number; body?: unknown } = {}) =>
  new Request(`http://localhost${route}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(desk !== undefined ? { "x-floortest-desk": String(desk) } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) });

/** A signed-in person with Terms ticked; two-step on by default (owners and admins need it to manage). */
async function person({ twoStep = true, plan = "team" } = {}): Promise<Person> {
  const { q, now } = await import("../src/lib/db");
  const { sealSecret, newTotpSecret } = await import("../src/lib/totp");
  const { hashPassword } = await import("../src/lib/password-hash");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const n = ++serial;
  const secret = twoStep ? newTotpSecret() : null;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_secret, totp_enabled_at) VALUES (?, ?, ?, ?, ?, 'dj', 'UTC', ?, ?, ?, ?) RETURNING id",
    `team${n}@example.test`, await hashPassword(PASSWORD), `Team ${n}`, `teamacct${n}`, plan, now(), now(),
    secret ? sealSecret(secret, process.env.APP_SECRET!) : null, secret ? now() : null,
  ))!.id);
  const { accessToken } = await issueAppSession(id, "test");
  const terms = await import("../src/app/api/v1/terms/route");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", "POST", { body: { tick: true, hash: state.hash } })));
  return { id, token: accessToken, secret };
}

async function teams(on: boolean) {
  const { q, now } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', ?, ?) ON CONFLICT (key) DO UPDATE SET on_ = excluded.on_", on ? 1 : 0, now());
}

async function join(desk: number, who: number, role: "member" | "admin" = "member") {
  const { q, now } = await import("../src/lib/db");
  return (await q.get<{ id: number }>("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?) RETURNING id", desk, who, role, now() + ++serial))!.id;
}

/** A fresh two-step code: each step-up spends one, so tests move through the time steps. */
let step = 0;
async function code(p: Person) {
  const { totpCode, currentStep } = await import("../src/lib/totp");
  return totpCode(p.secret!, currentStep() - 1 + (step++ % 3));
}

const api = async () => ({
  team: await import("../src/app/api/v1/team/route"),
  invites: await import("../src/app/api/v1/team/invites/route"),
  invite: await import("../src/app/api/v1/team/invites/[id]/route"),
  member: await import("../src/app/api/v1/team/members/[id]/route"),
  me: await import("../src/app/api/v1/me/route"),
});
const read = async (p: Person, desk?: number) => {
  const r = await api();
  return run(() => r.team.GET(req(p.token, "/api/v1/team", "GET", { desk })));
};
const patch = async (p: Person, id: number, body: unknown, desk?: number) => {
  const r = await api();
  return run(() => r.member.PATCH(req(p.token, `/api/v1/team/members/${id}`, "PATCH", { desk, body }), params(id) as never));
};
const remove = async (p: Person, id: number, body: unknown, desk?: number) => {
  const r = await api();
  return run(() => r.member.DELETE(req(p.token, `/api/v1/team/members/${id}`, "DELETE", { desk, body }), params(id) as never));
};
const inviteAs = async (p: Person, body: unknown, desk?: number) => {
  const r = await api();
  return run(() => r.invites.POST(req(p.token, "/api/v1/team/invites", "POST", { desk, body })));
};
const cancel = async (p: Person, id: number, desk?: number) => {
  const r = await api();
  return run(() => r.invite.DELETE(req(p.token, `/api/v1/team/invites/${id}`, "DELETE", { desk }), params(id) as never));
};

test("the read carries exactly these fields; a Member sees what the website's Team page shows", async () => {
  await teams(true);
  const owner = await person();
  const admin = await person();
  const mem = await person({ twoStep: false });
  await join(owner.id, admin.id, "admin");
  const memberId = await join(owner.id, mem.id);
  assert.equal((await inviteAs(owner, { email: "newcomer@example.test", role: "member" })).status, 201);

  const r = await read(owner);
  assert.equal(r.status, 200);
  const t = await r.json();
  assert.deepEqual(Object.keys(t).sort(), ["canManage", "invites", "members", "owner", "role", "seats", "twoStep", "used"]);
  assert.equal(t.role, "owner");
  assert.equal(t.canManage, true);
  assert.deepEqual(Object.keys(t.owner).sort(), ["email", "name"]);
  for (const m of t.members) assert.deepEqual(Object.keys(m).sort(), ["email", "id", "joinedAt", "name", "paused", "role", "runsCallouts", "twoStep", "you"]);
  assert.deepEqual(t.members.map((m: { role: string; twoStep: boolean | null }) => [m.role, m.twoStep]), [["admin", true], ["member", null]]);
  assert.deepEqual(Object.keys(t.invites[0]).sort(), ["email", "expiresAt", "id", "role"]);
  assert.equal(t.used, 4);

  const asMember = await (await read(mem, owner.id)).json();
  assert.equal(asMember.role, "member");
  assert.equal(asMember.canManage, false);
  assert.equal(asMember.members.find((m: { id: number }) => m.id === memberId).you, true);
  assert.deepEqual(asMember.invites, []);
  // Three people; the owner's read above counts the waiting invite as well.
  assert.equal(asMember.used, 3);
  // The person's own desk: the owner of it, no members.
  const own = await (await read(mem)).json();
  assert.equal(own.role, "owner");
  assert.equal(own.members.length, 0);
});

test("a Member's read has the same fields, with names and roles only for other people", async () => {
  await teams(true);
  const { q } = await import("../src/lib/db");
  const owner = await person();
  const withStep = await person();
  const noStep = await person({ twoStep: false });
  const mem = await person({ twoStep: false });
  await join(owner.id, withStep.id, "admin");
  await join(owner.id, noStep.id, "admin");
  await join(owner.id, mem.id);
  assert.equal((await inviteAs(owner, { email: "waiting@example.test", role: "member" })).status, 201);
  const email = async (p: Person) => (await q.get<{ email: string }>("SELECT email FROM users WHERE id = ?", p.id))!.email;

  const full = await (await read(owner)).json();
  const res = await read(mem, owner.id);
  const raw = await res.text();
  const t = JSON.parse(raw);
  assert.deepEqual(Object.keys(t).sort(), Object.keys(full).sort());
  assert.deepEqual(Object.keys(t.owner).sort(), ["email", "name"]);
  for (const m of t.members) assert.deepEqual(Object.keys(m).sort(), Object.keys(full.members[0]).sort());
  assert.equal(t.owner.email, "");
  assert.deepEqual(t.members.map((m: { email: string; twoStep: boolean | null }) => [m.email, m.twoStep]), [["", null], ["", null], [await email(mem), null]]);
  for (const p of [owner, withStep, noStep]) assert.ok(!raw.includes(await email(p)), "no one else's address");
  assert.ok(!raw.includes("waiting@example.test"));
  assert.deepEqual(t.invites, []);
  assert.equal(t.used, 1 + t.members.length, "the people on the list and the owner");
  assert.equal(full.used, 1 + full.members.length + 1, "and the waiting invite");

  // An A&R / Admin reads everything the owner does.
  const asAdmin = await (await read(withStep, owner.id)).json();
  assert.equal(asAdmin.owner.email, await email(owner));
  assert.deepEqual(asAdmin.members.map((m: { email: string }) => m.email), full.members.map((m: { email: string }) => m.email));
  assert.deepEqual(asAdmin.members.map((m: { twoStep: boolean | null }) => m.twoStep), [true, false, null]);
  assert.equal(asAdmin.invites.length, 1);
  assert.equal(asAdmin.used, 5);

  // One without two-step sign-in works as a Member, and reads what a Member does: their own email and two-step only.
  const rawPlain = await (await read(noStep, owner.id)).text();
  const asPlain = JSON.parse(rawPlain);
  assert.equal(asPlain.role, "member");
  assert.equal(asPlain.canManage, false);
  assert.equal(asPlain.owner.email, "");
  assert.deepEqual(asPlain.members.map((m: { email: string; twoStep: boolean | null }) => [m.email, m.twoStep]), [["", null], [await email(noStep), false], ["", null]]);
  for (const p of [owner, withStep, mem]) assert.ok(!rawPlain.includes(await email(p)), "no one else's address");
  assert.ok(!rawPlain.includes("waiting@example.test"));
  assert.deepEqual(asPlain.invites, []);
  assert.equal(asPlain.used, 1 + asPlain.members.length);

  // An owner without two-step sign-in can't change the team, and still sees all of it.
  await q.run("UPDATE users SET totp_enabled_at = NULL, totp_secret = NULL WHERE id = ?", owner.id);
  const later = await (await read(owner)).json();
  assert.equal(later.canManage, false);
  assert.equal(later.owner.email, await email(owner));
  assert.equal(later.invites.length, 1);
  assert.equal(later.members.filter((m: { email: string }) => m.email).length, 3);
});

test("two desks: nothing on desk B can be read, changed or removed from desk A", async () => {
  await teams(true);
  const a = await person();
  const b = await person();
  const bMate = await person();
  const bMember = await join(b.id, bMate.id);
  assert.equal((await inviteAs(b, { email: "bonly@example.test", role: "member" })).status, 201);
  const bInvite = (await (await read(b)).json()).invites[0].id;

  // A's own desk never lists B's people.
  assert.equal((await (await read(a)).json()).members.length, 0);
  // B's ids from A's desk: 404, never 409 or 403, and nothing changes.
  assert.equal((await patch(a, bMember, { runsCallouts: true })).status, 404);
  assert.equal((await patch(a, bMember, { role: "admin", password: PASSWORD, code: await code(a) })).status, 404);
  assert.equal((await remove(a, bMember, { password: PASSWORD, code: await code(a) })).status, 404);
  assert.equal((await cancel(a, bInvite)).status, 404);
  const still = await (await read(b)).json();
  assert.equal(still.members.length, 1);
  assert.equal(still.members[0].runsCallouts, false);
  assert.equal(still.members[0].role, "member");
  assert.equal(still.invites.length, 1);
  // Naming B's desk A isn't on: the desk check refuses before any team route runs.
  assert.equal((await read(a, b.id)).status, 409);
  // Malformed ids: the same 404.
  for (const bad of ["0", "-1", "abc", "1e3"]) {
    const r = await api();
    assert.equal((await run(() => r.member.PATCH(req(a.token, `/api/v1/team/members/${bad}`, "PATCH", { body: { runsCallouts: true } }), params(bad) as never))).status, 404);
  }
});

test("a Member can change nothing; an A&R / Admin can't raise roles, invite admins or remove admins", async () => {
  await teams(true);
  const owner = await person();
  const admin = await person();
  const admin2 = await person();
  const mem = await person();
  const mem2 = await person();
  await join(owner.id, admin.id, "admin");
  const admin2Id = await join(owner.id, admin2.id, "admin");
  await join(owner.id, mem.id);
  const mem2Id = await join(owner.id, mem2.id);
  // Five people fill the Team plan's five seats: two add-on seats leave room for the admin's invite below.
  const { setExtraSeats } = await import("../src/lib/account-members");
  await setExtraSeats(owner.id, 2);

  assert.equal((await inviteAs(mem, { email: "x@example.test", role: "member" }, owner.id)).status, 403);
  assert.equal((await patch(mem, mem2Id, { runsCallouts: true }, owner.id)).status, 403);
  assert.equal((await remove(mem, mem2Id, { password: PASSWORD, code: await code(mem) }, owner.id)).status, 403);

  assert.equal((await inviteAs(admin, { email: "y@example.test", role: "admin" }, owner.id)).status, 403);
  assert.equal((await inviteAs(admin, { email: "y@example.test", role: "member" }, owner.id)).status, 201);
  assert.equal((await patch(admin, mem2Id, { role: "admin", password: PASSWORD, code: await code(admin) }, owner.id)).status, 403);
  assert.equal((await remove(admin, admin2Id, { password: PASSWORD, code: await code(admin) }, owner.id)).status, 403);
  // An admin can't raise themselves: roles are the owner's.
  const selfId = (await (await read(admin, owner.id)).json()).members.find((m: { you: boolean }) => m.you).id;
  assert.equal((await patch(admin, selfId, { role: "admin", password: PASSWORD, code: await code(admin) }, owner.id)).status, 403);
  // But an admin may let a Member run callouts.
  const r = await patch(admin, mem2Id, { runsCallouts: true }, owner.id);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).member.runsCallouts, true);
});

test("raising a role and removing someone need the password and code; a wrong one changes nothing", async () => {
  await teams(true);
  const owner = await person();
  const mem = await person();
  const mate = await person();
  const memId = await join(owner.id, mem.id);
  const mateId = await join(owner.id, mate.id);

  for (const body of [{ role: "admin" }, { role: "admin", password: PASSWORD, code: "000000" }, { role: "admin", password: "wrong", code: await code(owner) }]) {
    const r = await patch(owner, memId, body);
    assert.equal(r.status, 403);
    assert.equal((await r.json()).error, "That password or code isn't right.");
  }
  assert.equal((await (await read(owner)).json()).members.find((m: { id: number }) => m.id === memId).role, "member");
  const up = await patch(owner, memId, { role: "admin", password: PASSWORD, code: await code(owner) });
  assert.equal(up.status, 200);
  // The answer is the owner's own view of the person: their email and two-step too.
  const { q } = await import("../src/lib/db");
  const memEmail = (await q.get<{ email: string }>("SELECT email FROM users WHERE id = ?", mem.id))!.email;
  const raised = (await up.json()).member;
  assert.deepEqual([raised.role, raised.email, raised.twoStep], ["admin", memEmail, true]);
  // Lowering takes no step-up.
  assert.equal((await patch(owner, memId, { role: "member" })).status, 200);

  assert.equal((await remove(owner, mateId, {})).status, 403);
  assert.equal((await remove(owner, mateId, { password: PASSWORD, code: "000000" })).status, 403);
  assert.equal((await (await read(owner)).json()).members.length, 2);
  const gone = await remove(owner, mateId, { password: PASSWORD, code: await code(owner) });
  assert.deepEqual(await gone.json(), { ok: true, left: false });
  // The id was on this desk and is gone now: still the plain 404.
  assert.equal((await patch(owner, mateId, { runsCallouts: true })).status, 404);

  // One change at a time.
  assert.equal((await patch(owner, memId, { role: "admin", runsCallouts: true })).status, 400);
  assert.equal((await patch(owner, memId, {})).status, 400);
});

test("leaving needs no step-up; the owner has no membership to change; cancelling an invite twice says it's gone", async () => {
  await teams(true);
  const owner = await person();
  const mem = await person({ twoStep: false });
  const memId = await join(owner.id, mem.id);
  const left = await remove(mem, memId, {}, owner.id);
  assert.deepEqual(await left.json(), { ok: true, left: true });
  assert.equal((await read(mem, owner.id)).status, 409);

  // The owner isn't in members, so no id reaches them.
  assert.ok(!(await (await read(owner)).json()).members.some((m: { you: boolean }) => m.you));

  assert.equal((await inviteAs(owner, { email: "z@example.test", role: "member" })).status, 201);
  const inv = (await (await read(owner)).json()).invites[0].id;
  assert.deepEqual(await (await cancel(owner, inv)).json(), { ok: true });
  const again = await cancel(owner, inv);
  assert.equal(again.status, 404);
  assert.equal((await again.json()).error, "That invite isn't waiting any more.");
});

test("an owner without two-step reads but can't manage; teams off answers 404 everywhere; /me says whether teams are on", async () => {
  await teams(true);
  const owner = await person({ twoStep: false });
  const mem = await person();
  const memId = await join(owner.id, mem.id);
  const t = await (await read(owner)).json();
  assert.equal(t.canManage, false);
  assert.equal(t.twoStep, false);
  assert.equal((await inviteAs(owner, { email: "q@example.test", role: "member" })).status, 403);
  assert.equal((await patch(owner, memId, { runsCallouts: true })).status, 403);
  assert.equal((await remove(owner, memId, { password: PASSWORD })).status, 403);

  const r = await api();
  assert.equal((await (await run(() => r.me.GET(req(owner.token, "/api/v1/me")))).json()).teams, true);
  await teams(false);
  assert.equal((await (await run(() => r.me.GET(req(owner.token, "/api/v1/me")))).json()).teams, false);
  assert.equal((await read(owner)).status, 404);
  assert.equal((await inviteAs(owner, { email: "q@example.test", role: "member" })).status, 404);
  assert.equal((await patch(owner, memId, { runsCallouts: true })).status, 404);
  assert.equal((await remove(owner, memId, {})).status, 404);
  assert.equal((await cancel(owner, 1)).status, 404);
  await teams(true);
});

test("leaving a desk: a body that can't be read removes no one; an empty one still leaves", async () => {
  const { q } = await import("../src/lib/db");
  const { unusable, withBody } = await import("./unreadable-body");
  const { DELETE } = await import("../src/app/api/v1/team/members/[id]/route");
  await teams(true);
  const owner = await person();
  const mem = await person({ twoStep: false });
  const id = await join(owner.id, mem.id);
  const send = (body: BodyInit | null) => run(() => DELETE(withBody(`http://localhost/api/v1/team/members/${id}`, "DELETE", mem.token, body, { "x-floortest-desk": String(owner.id) }), params(id) as never));
  const there = () => q.count("SELECT COUNT(*) AS n FROM account_members WHERE id = ?", id);
  for (const [what, body, status] of unusable()) {
    assert.equal((await send(body)).status, status, what);
    assert.equal(await there(), 1, what);
  }
  assert.deepEqual(await (await send(null)).json(), { ok: true, left: true });
});

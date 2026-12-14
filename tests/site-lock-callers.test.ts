import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { testDataDir } from "./test-db";
import { form, inRequest, type Jar } from "./request-scope";

// The site lock, run for real (Safety's review of #532): every place that hands out a pass, with the lock off, the
// switch unreadable and the lock turned back on; who may flip it; and how reads are shared and failures remembered.
process.env.DATA_DIR = testDataDir("ft-site-lock-callers-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
process.env.SITE_PASSWORD = "lock-callers-only";
process.env.ADMIN_EMAILS = "lock-super@example.test";
delete process.env.VERCEL_ENV;
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;

const SITE = "https://floortest.app";
const PASSWORD = "lock-callers-only";
type State = "off" | "unreadable" | "relocked";

let n = 0;
async function user(email: string, extra: { verified?: boolean; totp?: boolean } = {}) {
  const { q, now } = await import("../src/lib/db");
  n++;
  return (await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    email,
    `User ${n}`,
    `lockuser${n}`,
    now(),
    extra.verified === false ? null : now(),
    extra.totp ? now() : null,
  ))!.id;
}

let boss: number | undefined;
async function flip(on: boolean) {
  boss ??= await user("lock-super@example.test", { totp: true });
  const { setSwitch } = await import("../src/lib/switches");
  await setSwitch("site_lock", on, boss);
  // updated_at is the generation; two flips in one test must never share a millisecond.
  await new Promise((r) => setTimeout(r, 5));
}

/** Makes only the site_lock read fail (the rest of the database keeps working), until the returned undo runs. */
async function breakLockRead() {
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const quiet = console.error;
  q.get = ((sql: string, ...a: unknown[]) => {
    if (/updated_at FROM switches/.test(sql)) return Promise.reject(new Error("database down"));
    return (real as (s: string, ...r: unknown[]) => Promise<unknown>)(sql, ...a);
  }) as typeof q.get;
  console.error = () => {};
  return () => {
    q.get = real;
    console.error = quiet;
  };
}

/**
 * Puts the lock in `state` and runs `check` with the pass a browser should get then (null: none). Each state starts
 * from a clean read.
 */
async function inState(state: State, check: (want: string | null) => Promise<void>) {
  const g = await import("../src/lib/site-gate");
  let undo = () => {};
  if (state === "off") await flip(false);
  if (state === "relocked") {
    await flip(false);
    await flip(true);
  }
  g.forgetGateLock();
  const want = state === "relocked" ? await g.gatePass() : null;
  if (state === "relocked") assert.ok(want, "a re-locked site hands out a pass");
  if (state === "unreadable") undo = await breakLockRead();
  try {
    g.forgetGateLock();
    await check(want);
  } finally {
    undo();
    g.forgetGateLock();
  }
}

const STATES: State[] = ["off", "unreadable", "relocked"];

test("the invite link: a pass only for the current lock, none while open or unreadable", async () => {
  const { q, now } = await import("../src/lib/db");
  const { GET } = await import("../src/app/invite/[code]/route");
  for (const state of STATES) {
    const code = `FLOOR-${state.toUpperCase().padEnd(10, "X")}`;
    await q.run("INSERT INTO invites (code, max_uses, note, email, created_at) VALUES (?, 1, '', ?, ?)", code, `${state}@x.io`, now());
    await inState(state, async (want) => {
      const res = await GET(new Request(`${SITE}/invite/${code}`), { params: Promise.resolve({ code }) } as RouteContext<"/invite/[code]">);
      assert.equal(res.cookies.get("ft_gate")?.value ?? null, want, state);
    });
  }
});

test("the team invite's sign-up link: a pass only for the current lock", async () => {
  const { q, now } = await import("../src/lib/db");
  const { GET } = await import("../src/app/join/[token]/signup/route");
  // A desk owned by the super admin has teams on (teamsOn), so its invites are live.
  boss ??= await user("lock-super@example.test", { totp: true });
  for (const state of STATES) {
    const secret = `team-${state}-${crypto.randomBytes(8).toString("hex")}`;
    await q.run(
      "INSERT INTO account_invites (account_id, email, role, token_hash, created_at, expires_at) VALUES (?, ?, 'member', ?, ?, ?)",
      boss,
      `team-${state}@x.io`,
      crypto.createHash("sha256").update(secret, "utf8").digest("hex"),
      now(),
      now() + 86_400_000,
    );
    await inState(state, async (want) => {
      const res = await GET(new Request(`${SITE}/join/${secret}/signup`), { params: Promise.resolve({ token: secret }) } as RouteContext<"/join/[token]/signup">);
      assert.match(res.headers.get("location") ?? "", /\/signup\?team=/, `${state}: the invite is live`);
      assert.equal(res.cookies.get("ft_gate")?.value ?? null, want, state);
    });
  }
});

test("the coming-soon form: a pass only for the current lock; while unreadable it never says whether the password was right", async () => {
  const { unlockSite } = await import("../src/app/coming-soon/actions");
  let ip = 0;
  for (const state of STATES) {
    await inState(state, async (want) => {
      const jar: Jar = new Map();
      const out = await inRequest(jar, `203.0.113.${++ip}`, () => unlockSite(undefined, form({ password: PASSWORD, next: "/dashboard" })));
      assert.equal(jar.get("ft_gate") ?? null, want, state);
      if (state === "unreadable") {
        assert.deepEqual(out.answer, { error: "The site can't be unlocked right now. Try again in a minute." });
        const wrong = await inRequest(new Map(), `203.0.113.${++ip}`, () => unlockSite(undefined, form({ password: "not-it", next: "/" })));
        assert.deepEqual(wrong.answer, out.answer, "a wrong password gets the same answer during an outage");
      } else assert.equal(out.redirect, "/dashboard", state);
    });
  }
});

test("signing in: a pass only for the current lock", async () => {
  const { createSession } = await import("../src/lib/auth");
  const id = await user("signin-lock@example.test");
  for (const state of STATES) {
    await inState(state, async (want) => {
      const jar: Jar = new Map();
      await inRequest(jar, "198.51.100.1", () => createSession(id));
      assert.ok([...jar.keys()].some((k) => k.includes("session")), `${state}: signed in`);
      assert.equal(jar.get("ft_gate") ?? null, want, state);
    });
  }
});

test("the receipt shows the sign-up invite only while the site is open", async () => {
  const { gateLock } = await import("../src/lib/site-gate");
  const page = fs.readFileSync(new URL("../src/app/receipt/[token]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /const invite = !\(await gateLock\(\)\) && /, "the receipt asks gateLock()");
  for (const state of STATES) await inState(state, async () => assert.equal((await gateLock()) === null, state === "off", state));
});

test("only the super admin can flip the lock, and a flip to the state it has writes nothing", async () => {
  const { q, now } = await import("../src/lib/db");
  const { createOpsSession } = await import("../src/lib/ops");
  const { flipSwitch } = await import("../src/app/admin/actions");
  await flip(true);
  const gen = async () => String((await q.get<{ updated_at: number }>("SELECT updated_at FROM switches WHERE key = 'site_lock'"))!.updated_at);
  const before = await gen();

  // An ops team member with the "switches" area, two-step on, but not the super admin.
  const dev = await user("lock-dev@example.test", { totp: true });
  await q.run("INSERT INTO ops_members (user_id, role, created_at) VALUES (?, 'developer', ?)", dev, now());
  const devJar: Jar = new Map();
  await inRequest(devJar, "192.0.2.1", () => createOpsSession(dev));
  const refused = await inRequest(devJar, "192.0.2.1", () => flipSwitch("site_lock", false));
  assert.equal(refused.redirect, "/admin/no-access");
  assert.equal(await gen(), before, "nothing written");
  assert.ok(await q.get("SELECT 1 FROM admin_log WHERE admin_id = ? AND action = 'denied'", dev), "the refusal is logged");

  const superJar: Jar = new Map();
  await inRequest(superJar, "192.0.2.2", () => createOpsSession(boss!));
  await inRequest(superJar, "192.0.2.2", () => flipSwitch("site_lock", true));
  assert.equal(await gen(), before, "already on: no new generation, so nobody is signed out of the gate");
  await inRequest(superJar, "192.0.2.2", () => flipSwitch("site_lock", false));
  assert.notEqual(await gen(), before, "a real flip writes");
  assert.ok(await q.get("SELECT 1 FROM admin_log WHERE admin_id = ? AND action = 'switched off'", boss), "and is logged");
});

test("requests arriving together share one read; a failed read is remembered briefly, then tried again", async () => {
  const g = await import("../src/lib/site-gate");
  await flip(true);
  g.forgetGateLock();
  let r0 = g.lockReads();
  const shared = await Promise.all(Array.from({ length: 10 }, () => g.gateLock()));
  assert.equal(g.lockReads() - r0, 1, "ten at once, one read");
  assert.ok(shared.every((l) => l && l.gen === shared[0]!.gen));

  const undo = await breakLockRead();
  try {
    g.forgetGateLock();
    r0 = g.lockReads();
    const failed = await Promise.all(Array.from({ length: 10 }, () => g.gateLock()));
    // A cold read that fails is tried once more inside its budget (13 Dec): two queries, still shared by all ten.
    assert.equal(g.lockReads() - r0, 2, "a failing read is shared too, retry included");
    assert.ok(failed.every((l) => l && g.passFor(l) === null), "nobody gets a pass");
    await g.gateLock();
    assert.equal(g.lockReads() - r0, 2, "the failure is remembered: no new query right away");
    await new Promise((r) => setTimeout(r, g.LOCK_FAIL_CACHE_MS + 100));
    await g.gateLock();
    assert.equal(g.lockReads() - r0, 4, "and tried again (with its retry) after it runs out");
  } finally {
    undo();
    g.forgetGateLock();
  }
});

test("a failed read uses the last good one for up to 30 seconds, then locks", async (t) => {
  const g = await import("../src/lib/site-gate");
  await flip(true);
  g.forgetGateLock();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const good = (await g.gatePass())!;
  const undo = await breakLockRead();
  try {
    t.mock.timers.tick(g.LOCK_CACHE_MS + 1);
    assert.equal(await g.hasGatePass(good), true, "a busy moment doesn't lock out a pass holder");
    t.mock.timers.tick(g.LOCK_LAST_GOOD_MS);
    assert.equal(await g.hasGatePass(good), false, "after 30 seconds without a good read: locked");
  } finally {
    undo();
    t.mock.timers.reset();
    g.forgetGateLock();
  }
});

// Safety's limits for answering from a stale read (27 Nov): fresh for 5 s, then served while one refresh runs behind it,
// never past 30 s from the last good read; a failed refresh never extends that; past it the request waits, and a failure
// there locks.
const settle = () => new Promise((r) => setTimeout(r, 300));
/** Changes the switch row as another server would: this copy's memory is not told. */
async function flipElsewhere(on: boolean) {
  const { q } = await import("../src/lib/db");
  await q.run("UPDATE switches SET on_ = ?, updated_at = ? WHERE key = 'site_lock'", on ? 1 : 0, Date.now() + 1);
}

test("a stale read inside 30 seconds answers at once and refreshes behind it; a flip elsewhere lands within 30 seconds", async (t) => {
  const g = await import("../src/lib/site-gate");
  await flip(true);
  g.forgetGateLock();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    assert.ok(await g.gateLock(), "locked to start");
    await flipElsewhere(false);
    t.mock.timers.tick(g.LOCK_CACHE_MS + 1);
    const r0 = g.lockReads();
    assert.ok(await g.gateLock(), "stale: the old answer, without waiting");
    assert.equal(g.lockReads() - r0, 1, "one refresh started behind it");
    await g.gateLock();
    assert.equal(g.lockReads() - r0, 1, "and only one at a time");
    await settle();
    assert.equal(await g.gateLock(), null, "the refresh brought in the flip");
  } finally {
    t.mock.timers.reset();
    g.forgetGateLock();
  }
});

test("past 30 seconds the request waits for a fresh read instead of the stale one", async (t) => {
  const g = await import("../src/lib/site-gate");
  await flip(true);
  g.forgetGateLock();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    assert.ok(await g.gateLock());
    await flipElsewhere(false);
    t.mock.timers.tick(g.LOCK_LAST_GOOD_MS);
    assert.equal(await g.gateLock(), null, "the flip, read before answering");
  } finally {
    t.mock.timers.reset();
    g.forgetGateLock();
  }
});

test("a failed refresh never extends the stale read: past 30 seconds the site locks", async (t) => {
  const g = await import("../src/lib/site-gate");
  await flip(true);
  g.forgetGateLock();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const good = (await g.gatePass())!;
  const undo = await breakLockRead();
  try {
    t.mock.timers.tick(g.LOCK_CACHE_MS + 1);
    assert.equal(await g.hasGatePass(good), true, "stale and inside the cap");
    await settle(); // the refresh behind it fails
    t.mock.timers.tick(g.LOCK_FAIL_CACHE_MS + 1);
    assert.equal(await g.hasGatePass(good), true, "still inside the cap");
    await settle();
    t.mock.timers.tick(g.LOCK_LAST_GOOD_MS - g.LOCK_CACHE_MS - g.LOCK_FAIL_CACHE_MS);
    assert.equal(await g.hasGatePass(good), false, "30 s after the last good read, failures don't keep it: locked");
  } finally {
    undo();
    t.mock.timers.reset();
    g.forgetGateLock();
  }
});

test("a read that started before a flip never caches the old state", async () => {
  const g = await import("../src/lib/site-gate");
  const { q } = await import("../src/lib/db");
  await flip(true);
  g.forgetGateLock();
  const real = q.get;
  let release = () => {};
  q.get = ((sql: string, ...a: unknown[]) => {
    if (!/updated_at FROM switches/.test(sql)) return (real as (s: string, ...r: unknown[]) => Promise<unknown>)(sql, ...a);
    return new Promise<unknown>((resolve) => (release = () => resolve({ on: 1, updated_at: "stale" })));
  }) as typeof q.get;
  const early = g.gateLock();
  q.get = real;
  await flip(false); // setSwitch calls forgetGateLock()
  release();
  assert.equal((await early)?.gen, "stale", "the early caller gets what it asked for");
  assert.equal(await g.gateLock(), null, "but the next request reads the flip, not the stale answer");
  g.forgetGateLock();
});

// Found while checking e2e:site-lock on #754 (Safety, 25 Nov): the proxy runs its own copy of this module, and a flip
// in the admin action's copy didn't clear it, so a failed read there would fall back to the pre-flip lock.
test("a flip in one copy of the gate reaches another copy, even when that copy's next read fails", async (t) => {
  const admin = await import("../src/lib/site-gate");
  // A query string loads a second, separate copy of the module, as the proxy has.
  const copy = "../src/lib/site-gate.ts?copy=proxy";
  const proxy = (await import(copy)) as typeof admin;
  assert.notEqual(admin, proxy, "two copies, as in the running app");
  await flip(true);
  admin.forgetGateLock();
  proxy.forgetGateLock();
  const old = (await proxy.gatePass())!;
  assert.equal(await proxy.hasGatePass(old), true);
  await flip(false);
  await flip(true); // re-locked: a new generation, the old pass is no good
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const undo = await breakLockRead();
  try {
    t.mock.timers.tick(proxy.LOCK_CACHE_MS + 1);
    assert.equal(await proxy.hasGatePass(old), false, "the proxy's copy must not fall back to the lock before the flip");
  } finally {
    undo();
    t.mock.timers.reset();
    admin.forgetGateLock();
    proxy.forgetGateLock();
  }
});

// Signed-in people keep working when the site re-locks (owner, 14 Nov): a live session gets through the proxy; a
// signed-out visitor, an old pass, and any session that isn't live get Coming soon.
async function session(userId: number, o: { expiresIn?: number; seenAgo?: number; kind?: string } = {}) {
  const { q, now } = await import("../src/lib/db");
  const token = crypto.randomBytes(32).toString("base64url");
  const t = now();
  await q.run(
    "INSERT INTO sessions (token_hash, user_id, expires_at, created_at, device, last_seen_at, kind) VALUES (?,?,?,?,?,?,?)",
    crypto.createHash("sha256").update(token).digest("hex"),
    userId,
    t + (o.expiresIn ?? 86_400_000),
    t - (o.seenAgo ?? 0),
    "test",
    t - (o.seenAgo ?? 0),
    o.kind ?? "web",
  );
  return token;
}

async function comingSoon(cookies: { gate?: string; session?: string }) {
  const { NextRequest } = await import("next/server");
  const { proxy } = await import("../src/proxy");
  const cookie = [cookies.gate ? `ft_gate=${cookies.gate}` : "", cookies.session ? `floortest_session=${cookies.session}` : ""].filter(Boolean).join("; ");
  const res = await proxy(new NextRequest(`${SITE}/dashboard`, { headers: cookie ? { cookie } : {} }));
  return /\/coming-soon/.test(res.headers.get("x-middleware-rewrite") ?? "");
}

async function relock() {
  const g = await import("../src/lib/site-gate");
  await flip(false);
  const old = (await (g.forgetGateLock(), g.gatePass())) ?? undefined;
  await flip(true);
  g.forgetGateLock();
  g.forgetSessionChecks();
  return { g, oldPass: old };
}

test("after a re-lock a signed-in person still gets in; a signed-out visitor and an old pass get Coming soon", async () => {
  const id = await user("relock-member@example.test");
  const live = await session(id);
  await flip(true);
  const { g } = await relock();
  const old = g.gateToken(PASSWORD, "an-old-generation");
  assert.equal(await comingSoon({ session: live }), false, "signed in: keeps working");
  assert.equal(await comingSoon({}), true, "signed out: Coming soon");
  assert.equal(await comingSoon({ gate: old }), true, "an old-generation pass: Coming soon");
  assert.equal(await comingSoon({ gate: old, session: live }), false, "an old pass plus a live session: in, through the session");
});

test("only a live session counts: expired, idle, app, suspended, signed out or forged get Coming soon", async () => {
  const { q, now } = await import("../src/lib/db");
  const { WEB_IDLE_MS } = await import("../src/lib/sessions");
  const id = await user("relock-checks@example.test");
  const expired = await session(id, { expiresIn: -1 });
  const idle = await session(id, { seenAgo: WEB_IDLE_MS + 60_000 });
  const app = await session(id, { kind: "app" });
  const signedOut = await session(id);
  await q.run("DELETE FROM sessions WHERE token_hash = ?", crypto.createHash("sha256").update(signedOut).digest("hex"));
  const suspendedId = await user("relock-suspended@example.test");
  const suspended = await session(suspendedId);
  await q.run("UPDATE users SET suspended_at = ? WHERE id = ?", now(), suspendedId);
  await relock();
  for (const [name, token] of Object.entries({
    expired,
    idle,
    app,
    signedOut,
    suspended,
    forged: crypto.randomBytes(32).toString("base64url"),
    malformed: "' OR 1=1 --",
  }))
    assert.equal(await comingSoon({ session: token }), true, name);
});

test("signing out everywhere ends the way in within the session cache window", async (t) => {
  const { q } = await import("../src/lib/db");
  const id = await user("relock-revoke@example.test");
  const token = await session(id);
  const { g } = await relock();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    assert.equal(await comingSoon({ session: token }), false);
    await q.run("DELETE FROM sessions WHERE user_id = ?", id);
    t.mock.timers.tick(g.SESSION_CACHE_MS + 1);
    t.mock.timers.tick(g.LOCK_CACHE_MS); // the switch read runs out too; it is read again for real
    assert.equal(await comingSoon({ session: token }), true, "gone after the cache window");
  } finally {
    t.mock.timers.reset();
    g.forgetGateLock();
  }
});

test("switch unreadable: even a signed-in person gets Coming soon; a failed session check counts as signed out", async () => {
  const id = await user("relock-outage@example.test");
  const token = await session(id);
  const { g } = await relock();
  const undo = await breakLockRead();
  try {
    g.forgetGateLock();
    assert.equal(await comingSoon({ session: token }), true, "switch unreadable: locked for everyone");
  } finally {
    undo();
    g.forgetGateLock();
  }
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const quiet = console.error;
  q.get = ((sql: string, ...a: unknown[]) => {
    if (/FROM sessions s JOIN users/.test(sql) && /SELECT 1 AS one/.test(sql)) return Promise.reject(new Error("database down"));
    return (real as (s: string, ...r: unknown[]) => Promise<unknown>)(sql, ...a);
  }) as typeof q.get;
  console.error = () => {};
  try {
    g.forgetSessionChecks();
    assert.equal(await comingSoon({ session: token }), true, "session check failed: Coming soon");
  } finally {
    q.get = real;
    console.error = quiet;
    g.forgetSessionChecks();
  }
});

test("session checks are shared and remembered, and a pass holder never needs one", async () => {
  const id = await user("relock-shared@example.test");
  const token = await session(id);
  const { g } = await relock();
  await g.gateLock();
  let r0 = g.sessionLookups();
  const all = await Promise.all(Array.from({ length: 10 }, () => g.gateAdmits(undefined, token)));
  assert.ok(all.every(Boolean));
  assert.equal(g.sessionLookups() - r0, 1, "ten at once, one lookup");
  await g.gateAdmits(undefined, token);
  assert.equal(g.sessionLookups() - r0, 1, "remembered: no new lookup right away");
  r0 = g.sessionLookups();
  assert.equal(await g.gateAdmits((await g.gatePass())!, token), true);
  assert.equal(g.sessionLookups() - r0, 0, "a current pass is checked first, without touching sessions");
});

// Safety's follow-up to #532: the session check can't be used to wear down the database.
async function hashOf(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

test("made-up session tokens are never remembered; the remembered list stays bounded", async () => {
  const { q, now } = await import("../src/lib/db");
  const id = await user("relock-bounded@example.test");
  const live = await session(id);
  const { g } = await relock();
  for (let i = 0; i < 20; i++) assert.equal(await g.gateAdmits(undefined, crypto.randomBytes(32).toString("base64url")), false);
  assert.equal(g.rememberedSessions(), 0, "twenty made-up tokens: nothing remembered");
  assert.equal(await g.gateAdmits(undefined, live), true);
  assert.equal(g.rememberedSessions(), 1, "a live session is remembered");
  // Fill it to the limit with real sessions: the next one clears the list and starts again, never grows past it.
  const tokens = Array.from({ length: g.SESSION_CACHE_MAX }, () => crypto.randomBytes(32).toString("base64url"));
  const t = now();
  for (let i = 0; i < tokens.length; i += 500) {
    const part = tokens.slice(i, i + 500);
    await q.run(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, device, last_seen_at, kind) VALUES ${part.map(() => "(?,?,?,?,?,?,?)").join(",")}`,
      ...(await Promise.all(part.map(async (tok) => [await hashOf(tok), id, t + 86_400_000, t, "test", t, "web"]))).flat(),
    );
  }
  for (const tok of tokens) await g.gateAdmits(undefined, tok);
  assert.ok(g.rememberedSessions() <= g.SESSION_CACHE_MAX, "never more than the limit");
  assert.ok(g.rememberedSessions() < g.SESSION_CACHE_MAX, "the list was cleared when it filled");
  g.forgetSessionChecks();
});

test("at most SESSION_INFLIGHT_MAX session checks reach the database at once; the rest count as signed out", async () => {
  const { g } = await relock();
  await g.gateLock();
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const hold: (() => void)[] = [];
  q.get = ((sql: string, ...a: unknown[]) => {
    if (/SELECT 1 AS one FROM sessions/.test(sql)) return new Promise<unknown>((resolve) => hold.push(() => resolve(undefined)));
    return (real as (s: string, ...r: unknown[]) => Promise<unknown>)(sql, ...a);
  }) as typeof q.get;
  try {
    const r0 = g.sessionLookups();
    const extra = 5;
    const checks = Array.from({ length: g.SESSION_INFLIGHT_MAX + extra }, () => g.gateAdmits(undefined, crypto.randomBytes(32).toString("base64url")));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(g.sessionLookups() - r0, g.SESSION_INFLIGHT_MAX, "only the limit reached the database");
    hold.forEach((release) => release());
    assert.ok((await Promise.all(checks)).every((ok) => ok === false));
  } finally {
    q.get = real;
    g.forgetSessionChecks();
  }
});

test("after a failed session check, new checks are refused without a query for a moment, then tried again", async (t) => {
  const id = await user("relock-failcache@example.test");
  const token = await session(id);
  const { g } = await relock();
  await g.gateLock();
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const quiet = console.error;
  q.get = ((sql: string, ...a: unknown[]) => {
    if (/SELECT 1 AS one FROM sessions/.test(sql)) return Promise.reject(new Error("database down"));
    return (real as (s: string, ...r: unknown[]) => Promise<unknown>)(sql, ...a);
  }) as typeof q.get;
  console.error = () => {};
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    assert.equal(await g.gateAdmits(undefined, crypto.randomBytes(32).toString("base64url")), false);
    q.get = real;
    const r0 = g.sessionLookups();
    assert.equal(await g.gateAdmits(undefined, token), false, "within the fail window: refused");
    assert.equal(g.sessionLookups() - r0, 0, "and no query was made");
    t.mock.timers.tick(g.SESSION_FAIL_CACHE_MS + 1);
    t.mock.timers.tick(g.LOCK_CACHE_MS);
    assert.equal(await g.gateAdmits(undefined, token), true, "after it: checked again for real");
  } finally {
    t.mock.timers.reset();
    q.get = real;
    console.error = quiet;
    g.forgetSessionChecks();
    g.forgetGateLock();
  }
});

test("two flips to the same state at once make one write and one admin log line, in one transaction", async () => {
  const { q } = await import("../src/lib/db");
  const { setSwitch } = await import("../src/lib/switches");
  const { logAdmin } = await import("../src/lib/admin-log");
  await flip(true);
  boss ??= await user("lock-super@example.test", { totp: true });
  const before = (await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM admin_log WHERE action = 'race off'"))!.n;
  const log = (t: Parameters<typeof logAdmin>[4]) => logAdmin(boss!, "race off", "Site lock", "", t);
  const results = await Promise.all([setSwitch("site_lock", false, boss, log), setSwitch("site_lock", false, boss, log)]);
  assert.deepEqual(results.sort(), [false, true], "one changed it, the other found it already off");
  const after = (await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM admin_log WHERE action = 'race off'"))!.n;
  assert.equal(Number(after) - Number(before), 1, "one log line");
  // A log that fails rolls the flip back: the switch never changes without its line in the admin log.
  const gen = (await q.get<{ updated_at: string }>("SELECT updated_at FROM switches WHERE key = 'site_lock'"))!.updated_at;
  await new Promise((r) => setTimeout(r, 5));
  await assert.rejects(setSwitch("site_lock", true, boss, async () => Promise.reject(new Error("log down"))));
  const row = (await q.get<{ on_: number; updated_at: string }>("SELECT on_, updated_at FROM switches WHERE key = 'site_lock'"))!;
  assert.equal(Number(row.on_), 0, "still off");
  assert.equal(String(row.updated_at), String(gen), "same generation");
  const g = await import("../src/lib/site-gate");
  g.forgetGateLock();
});

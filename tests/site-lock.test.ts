import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { NextRequest } from "next/server";
import { testDataDir } from "./test-db";

// The site lock switch (owner's yes, 13 Nov; Safety's eight points): a throwaway database and a password, set before the
// app's modules load.
process.env.DATA_DIR = testDataDir("ft-site-lock-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
process.env.SITE_PASSWORD = "lock-test-only";
delete process.env.VERCEL_ENV;
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;

const SITE = "https://floortest.app";

async function gate() {
  // Open the throwaway database first: its first read builds every table (seconds on a busy machine), and the gate
  // counts any read over LOCK_READ_TIMEOUT_MS as unreadable. Production reads an open database, so only the test needs this.
  const { q } = await import("../src/lib/db");
  await q.get("SELECT 1 AS warm");
  const g = await import("../src/lib/site-gate");
  g.forgetGateLock();
  return g;
}

/** True when the proxy shows this browser the coming-soon page for a private page. */
async function shownComingSoon(cookie?: string) {
  const { proxy } = await import("../src/proxy");
  const res = await proxy(new NextRequest(`${SITE}/dashboard`, { headers: cookie ? { cookie: `ft_gate=${cookie}` } : {} }));
  return /\/coming-soon/.test(res.headers.get("x-middleware-rewrite") ?? "");
}

let boss: number | undefined;
async function flip(on: boolean) {
  const { setSwitch } = await import("../src/lib/switches");
  if (boss === undefined) {
    const { q, now } = await import("../src/lib/db");
    boss = (await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at) VALUES ('lock-boss@example.test', 'h', 'Boss', 'lockboss', 'free', 'dj', 'UTC', ?) RETURNING id",
      now(),
    ))!.id;
  }
  await setSwitch("site_lock", on, boss);
  // updated_at is the generation; make sure two flips in one test never share a millisecond.
  await new Promise((r) => setTimeout(r, 5));
}

test("site_lock is a plain site-wide switch, on until an admin first changes it", async () => {
  const { SWITCHES, isTargeted } = await import("../src/lib/switches");
  assert.equal(SWITCHES.site_lock.initial, true);
  assert.equal(isTargeted("site_lock"), false, "no rule: it acts on visitors without an account");
});

test("never flipped: locked, and a pass made before the switch existed still works", async () => {
  const g = await gate();
  assert.deepEqual(await g.gateLock(), { password: "lock-test-only", gen: "" });
  const old = g.gateToken("lock-test-only");
  assert.equal(await g.hasGatePass(old), true, "passes made before the switch stay good");
  assert.equal(await shownComingSoon(), true);
  assert.equal(await shownComingSoon(old), false);
});

test("off opens the site for everyone; on again voids every old pass", async () => {
  const g = await gate();
  const before = (await g.gatePass())!;
  await flip(false);
  assert.equal(await g.gateLock(), null, "the flip is seen at once in this process");
  assert.equal(await g.gatePass(), null, "nothing to hand out while open");
  assert.equal(await shownComingSoon(), false, "open: no pass needed");
  await flip(true);
  assert.equal(await shownComingSoon(before), true, "a pass from before the re-lock no longer opens it");
  const fresh = (await g.gatePass())!;
  assert.notEqual(fresh, before);
  assert.equal(await shownComingSoon(fresh), false, "a pass made after the re-lock does");
});

test("no SITE_PASSWORD: open whatever the switch says", async () => {
  const before = process.env.SITE_PASSWORD;
  try {
    delete process.env.SITE_PASSWORD;
    await flip(true);
    const g = await gate();
    assert.equal(await g.gateLock(), null);
    assert.equal(await shownComingSoon(), false);
  } finally {
    process.env.SITE_PASSWORD = before;
  }
});

test("the switch can't be read: the site stays locked and no pass works", async () => {
  const g = await gate();
  const good = (await g.gatePass())!;
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const quiet = console.error;
  try {
    q.get = (async () => {
      throw new Error("database down");
    }) as typeof q.get;
    console.error = () => {};
    g.forgetGateLock();
    assert.ok(await g.gateLock(), "still locked");
    assert.equal(await g.hasGatePass(good), false, "fail closed: even a good pass waits");
    assert.equal(await g.gatePass(), null, "and none is handed out");
  } finally {
    q.get = real;
    console.error = quiet;
    g.forgetGateLock();
  }
});

test("a slow read times out and keeps the site locked", async () => {
  const g = await gate();
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const quiet = console.error;
  try {
    q.get = (() => new Promise(() => {})) as typeof q.get;
    console.error = () => {};
    g.forgetGateLock();
    const t = Date.now();
    assert.ok(await g.gateLock());
    // No good read yet (a new server): it waits the longer first-read timeout, then stays locked.
    // A few seconds of slack: on a busy machine timers fire late, and 1 s failed a full run at load ~20. It still proves
    // the read gives up instead of hanging.
    assert.ok(Date.now() - t < g.LOCK_COLD_READ_TIMEOUT_MS + 4_000, "gives up after the timeout");
  } finally {
    q.get = real;
    console.error = quiet;
    g.forgetGateLock();
  }
});

test("a database waking from sleep (a 3 s read) still answers, so an open site isn't shown as locked", async () => {
  // 20 Nov: production logged 76 "site_lock read timed out" in a day, mostly fresh servers meeting a sleeping database;
  // with no earlier read to fall back on, each visitor got the coming-soon page.
  const g = await gate();
  await flip(false);
  const { q } = await import("../src/lib/db");
  const real = q.get;
  try {
    q.get = ((...args: Parameters<typeof real>) =>
      new Promise((r) => setTimeout(() => r(real(...args)), 3_000))) as typeof q.get;
    g.forgetGateLock();
    assert.equal(await g.gateLock(), null, "open once the database answers");
  } finally {
    q.get = real;
    g.forgetGateLock();
    await flip(true);
  }
});

test("a database slow to wake (a 7 s read) on a server with no good read yet still answers: open, not locked", async () => {
  // 7 Dec: three "keeping the site locked" timeouts at 10:12 UTC and one at 10:51, each a new server meeting a database
  // that took over 6 s to wake. With no earlier read to fall back on, visitors got the coming-soon page while it was off.
  const g = await gate();
  await flip(false);
  const { q } = await import("../src/lib/db");
  const real = q.get;
  try {
    q.get = ((...args: Parameters<typeof real>) => new Promise((r) => setTimeout(() => r(real(...args)), 7_000))) as typeof q.get;
    g.forgetGateLock();
    assert.equal(await g.gateLock(), null, "open once the database answers");
  } finally {
    q.get = real;
    g.forgetGateLock();
    await flip(true);
  }
});

test("the longer timeout is only for a read with no recent good read behind it, and is capped", async () => {
  const g = await gate();
  assert.ok(g.LOCK_COLD_READ_TIMEOUT_MS > g.LOCK_READ_TIMEOUT_MS);
  assert.ok(g.LOCK_COLD_READ_TIMEOUT_MS <= 15_000, "a cap, so a request never waits long on the gate");
  g.forgetGateLock();
  assert.equal(g.lockReadTimeout(), g.LOCK_COLD_READ_TIMEOUT_MS, "no good read yet: the longer wait");
  await g.gateLock();
  assert.equal(g.lockReadTimeout(), g.LOCK_READ_TIMEOUT_MS, "after a good read: the normal wait (a failure falls back to that read)");
  g.forgetGateLock();
});

test("requests arriving together on a new server share one slow first read", async () => {
  const g = await gate();
  const { q } = await import("../src/lib/db");
  const real = q.get;
  try {
    q.get = ((...args: Parameters<typeof real>) => new Promise((r) => setTimeout(() => r(real(...args)), 1_000))) as typeof q.get;
    g.forgetGateLock();
    const before = g.lockReads();
    await Promise.all([g.gateLock(), g.gateLock(), shownComingSoon(), shownComingSoon()]);
    assert.equal(g.lockReads() - before, 1, "one database read for all four");
  } finally {
    q.get = real;
    g.forgetGateLock();
  }
});

test("a read left over from before the server was paused isn't joined, so an open site isn't shown as locked", async () => {
  // 6 Dec: production logged "site_lock read timed out" 26 ms into requests. A refresh started in an earlier request
  // hung while Vercel froze the idle server; on wake its 6 s timer had already passed, and the next request joined it.
  const g = await gate();
  await flip(false);
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const realNow = Date.now;
  const quiet = console.error;
  let skew = 0;
  try {
    Date.now = () => realNow() + skew;
    console.error = () => {};
    g.forgetGateLock();
    assert.equal(await g.gateLock(), null, "a good read: open");
    // Past the cache window but inside the cap: the answer comes from the good read, and a refresh starts behind it.
    skew += g.LOCK_CACHE_MS + 1_000;
    q.get = (() => new Promise(() => {})) as typeof q.get;
    assert.equal(await g.gateLock(), null, "still open, refresh running behind");
    // The server is paused with that refresh hanging, and wakes after the cap has passed.
    skew += g.LOCK_LAST_GOOD_MS + 10_000;
    q.get = real;
    const t = realNow();
    assert.equal(await g.gateLock(), null, "a fresh read answers: still open");
    assert.ok(realNow() - t < 2_000, "didn't wait on the hung read");
  } finally {
    Date.now = realNow;
    q.get = real;
    console.error = quiet;
    g.forgetGateLock();
    await flip(true);
  }
});

test("a read that fails long after its timeout (frozen server) still locks its caller, but isn't remembered", async () => {
  // 7 Dec, after #931: two "keeping the site locked" timeouts 46 ms into /api/health requests. A read from an earlier page
  // request was frozen with its server; on wake its timer fired at once. Its caller stays locked (fail closed), but the
  // failure isn't cached, so the next request reads the switch again instead of meeting a false lock for 1.5 s.
  const g = await gate();
  await flip(false);
  const good = (await g.gatePass()) ?? g.gateToken("lock-test-only");
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const realNow = Date.now;
  const quietError = console.error;
  const quietInfo = console.info;
  const info: string[] = [];
  let skew = 0;
  try {
    Date.now = () => realNow() + skew;
    console.error = () => {};
    console.info = (...a: unknown[]) => void info.push(a.map(String).join(" "));
    g.forgetGateLock();
    const frozenBefore = g.lockFrozenReads();
    // The read fails after the server slept well past its timeout.
    q.get = (async () => {
      skew += g.LOCK_COLD_READ_TIMEOUT_MS + 5_000;
      throw new Error("site_lock read timed out");
    }) as typeof q.get;
    assert.ok(await g.gateLock(), "the frozen read's caller is locked, though the switch is off: never opens the gate");
    assert.equal(await g.hasGatePass(good), false, "and no pass gets through on it");
    assert.equal(g.lockFrozenReads() - frozenBefore, 2, "each frozen read is counted");
    assert.ok(info.some((l) => /\[site-gate\].*frozen/.test(l)), "and logged on its own info line");
    // Next request: the failure wasn't cached, so it reads the switch again at once.
    q.get = real;
    const before = g.lockReads();
    assert.equal(await g.gateLock(), null, "a fresh read answers: open");
    assert.equal(g.lockReads() - before, 1, "it read the switch instead of reusing a remembered failure");
  } finally {
    Date.now = realNow;
    q.get = real;
    console.error = quietError;
    console.info = quietInfo;
    g.forgetGateLock();
    await flip(true);
  }
});

test("a read that fails on time (database down) is still remembered for LOCK_FAIL_CACHE_MS", async () => {
  const g = await gate();
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const quiet = console.error;
  try {
    q.get = (async () => {
      throw new Error("database down");
    }) as typeof q.get;
    console.error = () => {};
    g.forgetGateLock();
    const frozenBefore = g.lockFrozenReads();
    assert.ok(await g.gateLock(), "locked");
    const before = g.lockReads();
    assert.ok(await g.gateLock(), "still locked");
    assert.equal(g.lockReads(), before, "no second read inside the failure window: an outage can't cause a stampede");
    assert.equal(g.lockFrozenReads(), frozenBefore, "not counted as frozen");
  } finally {
    q.get = real;
    console.error = quiet;
    g.forgetGateLock();
  }
});

test("the proxy reads the switch at most once per cache window", async () => {
  const g = await gate();
  const { q } = await import("../src/lib/db");
  const real = q.get;
  let reads = 0;
  try {
    q.get = ((...a: Parameters<typeof q.get>) => (reads++, real(...a))) as typeof q.get;
    for (let i = 0; i < 5; i++) await shownComingSoon();
    assert.equal(reads, 1);
  } finally {
    q.get = real;
    g.forgetGateLock();
  }
});

test("open paths never read the switch", async () => {
  const g = await gate();
  const { q } = await import("../src/lib/db");
  const { proxy } = await import("../src/proxy");
  const real = q.get;
  let reads = 0;
  try {
    q.get = ((...a: Parameters<typeof q.get>) => (reads++, real(...a))) as typeof q.get;
    await proxy(new NextRequest(`${SITE}/api/health`));
    await proxy(new NextRequest(`${SITE}/coming-soon`));
    assert.equal(reads, 0);
  } finally {
    q.get = real;
    g.forgetGateLock();
  }
});

const sources = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));

test("only the super admin with two-factor sign-in can flip it, and every flip is in the admin log", () => {
  const actions = fs.readFileSync(new URL("../src/app/admin/actions.ts", import.meta.url), "utf8");
  const flipSwitch = actions.slice(actions.indexOf("export async function flipSwitch(")).split("\nexport ")[0];
  assert.match(flipSwitch, /requireAdminAction\("super"\)/);
  assert.match(flipSwitch, /logAdmin\(/);
  const admin = fs.readFileSync(new URL("../src/lib/admin.ts", import.meta.url), "utf8");
  const requireAction = admin.slice(admin.indexOf("export async function requireAdminAction(")).split("\nexport ")[0];
  assert.match(requireAction, /adminReady\(u\)/, "admin actions need two-factor sign-in");
  const writers = sources("src").filter((f) => /setSwitch\(/.test(fs.readFileSync(f, "utf8")) && !f.endsWith("lib/switches.ts"));
  assert.deepEqual(writers, ["src/app/admin/actions.ts"], "no other code writes a switch");
});

test("every gate caller asks site-gate, and nothing reads SITE_PASSWORD on its own", () => {
  const readers = sources("src").filter((f) => /process\.env\.SITE_PASSWORD/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(readers, ["src/lib/site-gate.ts"]);
  const raw = sources("src").filter((f) => !f.endsWith("lib/site-gate.ts") && /gatePassword\(\)|gateToken\(/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(raw, [], "callers use gateLock / gatePass / passFor, which include the switch");
});

/** True when the proxy shows a signed-out visitor the coming-soon page at this address, with the lock on. */
async function gatedAt(path: string) {
  const { proxy } = await import("../src/proxy");
  const res = await proxy(new NextRequest(`${SITE}${path}`));
  return /\/coming-soon/.test(res.headers.get("x-middleware-rewrite") ?? "");
}

test("the waitlist 'no thanks' page opens while locked, and nothing beside or above it does (board #176)", async () => {
  const g = await gate();
  await flip(true);
  g.forgetGateLock();
  assert.equal(await gatedAt("/dashboard"), true, "the lock is on");
  for (const open of ["/waitlist/no-thanks", "/waitlist/no-thanks/", "/waitlist/no-thanks?t=abc.def"]) assert.equal(await gatedAt(open), false, `${open} opens`);
  for (const shut of ["/waitlist", "/waitlist/", "/waitlist/no-thanksx", "/waitlist/no", "/waitlist/no-thanks/%2e%2e/%2e%2e/dashboard", "/waitlist/no-thanks/../../dashboard", "//waitlist/no-thanks", "/waitlist/no-thanks.", "/waitlist/no-thanks%2F"])
    assert.equal(await gatedAt(shut), true, `${shut} stays locked`);
  // An encoded slash isn't a dot segment: the path stays under the page, and no route lives under it (next test), so it
  // reaches no gated page.
  const { proxy } = await import("../src/proxy");
  const res = await proxy(new NextRequest(`${SITE}/waitlist/no-thanks/..%2Fdashboard`));
  assert.ok(!/\/dashboard/.test(res.headers.get("x-middleware-rewrite") ?? ""), "never rewritten to the desk");
  assert.equal(new NextRequest(`${SITE}/waitlist/no-thanks/..%2Fdashboard`).nextUrl.pathname.startsWith("/waitlist/no-thanks/"), true);
  g.forgetGateLock();
});

test("account-email and newsletter unsubscribe links open while locked, and nothing beside or above them does (board #176)", async () => {
  const g = await gate();
  await flip(true);
  g.forgetGateLock();
  assert.equal(await gatedAt("/dashboard"), true, "the lock is on");
  for (const open of ["/unsubscribe/abc.def", "/unsubscribe/abc.def/", "/unsubscribe/abc.def?done=1", "/newsletter/unsubscribe/abc", "/newsletter/unsubscribe/abc/"])
    assert.equal(await gatedAt(open), false, `${open} opens`);
  for (const shut of [
    "/unsubscribex/abc",
    "/unsubscribe.",
    "/unsubscribe%2Fabc",
    "//unsubscribe/abc",
    "/unsubscribe/%2e%2e/dashboard",
    "/unsubscribe/../dashboard",
    "/newsletter",
    "/newsletter/",
    "/newsletter/unsubscribex",
    "/newsletter/confirm/abc",
    "/newsletter/unsubscribe/%2e%2e/%2e%2e/dashboard",
    "/newsletter/unsubscribe/../../dashboard",
    "//newsletter/unsubscribe/abc",
  ])
    assert.equal(await gatedAt(shut), true, `${shut} stays locked`);
  // A one-part name such as /unsubscribex is a receiving link, open whatever the gate says; /unsubscribe and /newsletter
  // themselves are reserved names, so they never are.
  const { proxy, receivingLinkPath } = await import("../src/proxy");
  assert.equal(receivingLinkPath("/unsubscribex"), true);
  for (const reserved of ["/unsubscribe", "/newsletter", "/waitlist"]) assert.equal(receivingLinkPath(reserved), false, `${reserved} is reserved`);
  for (const enc of ["/unsubscribe/..%2Fadmin", "/newsletter/unsubscribe/..%2F..%2Fadmin"]) {
    const res = await proxy(new NextRequest(`${SITE}${enc}`));
    assert.ok(!/\/admin/.test(res.headers.get("x-middleware-rewrite") ?? ""), `${enc} is never rewritten to admin`);
  }
  g.forgetGateLock();
});

test("the email-link open paths are exactly these three: a fourth needs its own review", () => {
  const src = fs.readFileSync("src/proxy.ts", "utf8");
  const m = /^const GATE_OPEN = (\[[^\]]*\]);$/m.exec(src);
  assert.ok(m, "GATE_OPEN is one literal line");
  const list: string[] = JSON.parse(m[1]);
  const base = ["/coming-soon", "/login", "/forgot", "/reset", "/restore", "/signed-out", "/c", "/join", "/manifest.webmanifest", "/invite", "/.well-known", "/sent", "/receipt"];
  assert.deepEqual(list.filter((p) => !base.includes(p)), ["/waitlist/no-thanks", "/unsubscribe", "/newsletter/unsubscribe"]);
  assert.deepEqual(list.slice(0, base.length), base, "the older entries are unchanged");
});

test("only the asking pages and their actions live under the email-link paths: anything new there would be public while locked", () => {
  assert.deepEqual(sources("src/app/waitlist/no-thanks").sort(), ["src/app/waitlist/no-thanks/actions.ts", "src/app/waitlist/no-thanks/page.tsx"]);
  assert.deepEqual(sources("src/app/unsubscribe").sort(), ["src/app/unsubscribe/[token]/page.tsx"]);
  assert.deepEqual(sources("src/app/newsletter/unsubscribe").sort(), ["src/app/newsletter/unsubscribe/[token]/actions.ts", "src/app/newsletter/unsubscribe/[token]/page.tsx"]);
});

test("a cold read that fails is tried once more inside the same budget: both failing keeps the site locked, and the logs carry no error text", async () => {
  const g = await gate();
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const [err, info] = [console.error, console.info];
  const logged: string[] = [];
  let tries = 0;
  try {
    console.error = console.info = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
    // The first try errors at once (the message names a host, as a driver error can); the second hangs.
    q.get = (() => {
      tries++;
      return tries === 1 ? Promise.reject(new Error("connect failed: secret-host.example user=owner")) : new Promise(() => {});
    }) as typeof q.get;
    g.forgetGateLock();
    const t = Date.now();
    const lock = await g.gateLock();
    assert.ok(lock, "still locked");
    assert.equal(await g.hasGatePass("anything", lock), false, "fail closed");
    assert.equal(tries, 2, "one retry, no more");
    // The retry gets only what's left of the cold budget (slack for late timers on a busy machine).
    assert.ok(Date.now() - t < g.LOCK_COLD_READ_TIMEOUT_MS + 4_000, "never past the cold budget");
    assert.ok(logged.some((l) => /first try error after \d+ ms, second try timeout after \d+ ms/.test(l)), logged.join(" | "));
    assert.ok(logged.some((l) => /keeping the site locked \(timeout after \d+ ms\)/.test(l)), logged.join(" | "));
    assert.ok(!logged.some((l) => /secret-host|user=|SELECT|site_lock read timed out/.test(l)), "durations and phase names only");
  } finally {
    q.get = real;
    [console.error, console.info] = [err, info];
    g.forgetGateLock();
  }
});

test("a cold read whose first try fails and second succeeds opens the site as the switch says", async () => {
  const g = await gate();
  await flip(false);
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const info = console.info;
  let tries = 0;
  try {
    console.info = () => {};
    q.get = ((...args: Parameters<typeof real>) => (++tries === 1 ? Promise.reject(new Error("blip")) : real(...args))) as typeof q.get;
    g.forgetGateLock();
    assert.equal(await g.gateLock(), null, "the switch is off: open");
    assert.equal(tries, 2);
  } finally {
    q.get = real;
    console.info = info;
    g.forgetGateLock();
    await flip(true);
  }
});

test("the retry fits the cold budget: the first try's share leaves room for a second", async () => {
  const g = await gate();
  assert.ok(g.LOCK_FIRST_TRY_SHARE > 0 && g.LOCK_FIRST_TRY_SHARE < 1);
  assert.ok(g.LOCK_COLD_READ_TIMEOUT_MS * g.LOCK_FIRST_TRY_SHARE > g.LOCK_READ_TIMEOUT_MS, "the first try still waits longer than a warm read");
  assert.ok(g.LOCK_COLD_READ_TIMEOUT_MS * (1 - g.LOCK_FIRST_TRY_SHARE) >= g.LOCK_RETRY_MIN_MS, "room for the second try");
});

test("a refresh that could outlive the last good read gets the cold budget, since its failure would lock the site", async () => {
  const g = await gate();
  await g.gateLock();
  const realNow = Date.now;
  try {
    const at = realNow();
    Date.now = () => at + (g.LOCK_LAST_GOOD_MS - g.LOCK_READ_TIMEOUT_MS) - 100;
    assert.equal(g.lockReadTimeout(), g.LOCK_READ_TIMEOUT_MS, "the good read still covers a failure at the normal timeout");
    Date.now = () => at + (g.LOCK_LAST_GOOD_MS - g.LOCK_READ_TIMEOUT_MS) + 100;
    assert.equal(g.lockReadTimeout(), g.LOCK_COLD_READ_TIMEOUT_MS, "it wouldn't: the longer wait, with its second try");
  } finally {
    Date.now = realNow;
    g.forgetGateLock();
  }
});

test("a read paused part-way, whose timer fires only a little late on wake, isn't remembered as a failure", async (t) => {
  // 14 Dec, 00:09:03Z: a refresh started on one request, the server was paused, and on wake its 6 s timer fired 0.6 s
  // late, inside LOCK_FROZEN_SLACK_MS: it was remembered as a failure, and the waking request met the lock. The
  // heartbeat sees the pause, so the failure isn't remembered and the next request reads the switch itself.
  const g = await gate();
  await flip(false);
  assert.equal(await g.gateLock(), null, "a good read: open");
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const quietError = console.error;
  const quietInfo = console.info;
  const errors: string[] = [];
  try {
    console.error = (...a: unknown[]) => void errors.push(a.map(String).join(" "));
    console.info = () => {};
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.now() });
    q.get = (() => new Promise(() => {})) as unknown as typeof q.get; // the database never answers while paused
    const frozenBefore = g.lockFrozenReads();
    const start = Date.now();
    t.mock.timers.setTime(start + g.LOCK_CACHE_MS + 1); // the cached read is stale: a refresh starts behind it
    assert.equal(await g.gateLock(), null, "answered from the last good read while the refresh runs");
    t.mock.timers.tick(g.LOCK_HEARTBEAT_MS * 2); // awake for half a second
    // Paused: the clock jumps with no timer running, to 0.6 s past the refresh's timeout.
    t.mock.timers.setTime(start + g.LOCK_CACHE_MS + 1 + g.LOCK_READ_TIMEOUT_MS + 600);
    t.mock.timers.tick(1);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((r) => setImmediate(r));
    assert.equal(g.lockFrozenReads() - frozenBefore, 1, "seen as paused, though its timer was only 0.6 s late");
    assert.ok(!errors.some((l) => /couldn't read site_lock/.test(l)), "not logged or remembered as a failed read");
  } finally {
    t.mock.timers.reset();
    q.get = real;
    console.error = quietError;
    console.info = quietInfo;
    g.forgetGateLock();
    await flip(true);
  }
});

test("the read's heartbeat is cleared on every exit: success, error and timeout leave no timer running", async (t) => {
  const g = await gate();
  const { q } = await import("../src/lib/db");
  const real = q.get;
  const quietError = console.error;
  const quietInfo = console.info;
  try {
    console.error = () => {};
    console.info = () => {};
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.now() });
    const live = new Set<unknown>();
    const mockedSet = globalThis.setInterval;
    const mockedClear = globalThis.clearInterval;
    globalThis.setInterval = ((...a: Parameters<typeof setInterval>) => {
      const id = mockedSet(...a);
      live.add(id);
      return id;
    }) as typeof setInterval;
    globalThis.clearInterval = ((id: Parameters<typeof clearInterval>[0]) => {
      live.delete(id);
      return mockedClear(id);
    }) as typeof clearInterval;
    const settle = async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    try {
      // Success.
      q.get = (async () => ({ on: 0, updated_at: 1 })) as unknown as typeof q.get;
      g.forgetGateLock();
      await g.gateLock();
      assert.equal(live.size, 0, "cleared after a good read");
      // Error.
      q.get = (async () => {
        throw new Error("database down");
      }) as typeof q.get;
      g.forgetGateLock();
      await g.gateLock();
      assert.equal(live.size, 0, "cleared after a failed read");
      // Timeout: the database never answers; both tries of the cold budget run out.
      q.get = (() => new Promise(() => {})) as unknown as typeof q.get;
      g.forgetGateLock();
      const locked = g.gateLock();
      for (let spent = 0; spent <= g.LOCK_COLD_READ_TIMEOUT_MS; spent += g.LOCK_HEARTBEAT_MS) {
        t.mock.timers.tick(g.LOCK_HEARTBEAT_MS);
        await settle();
      }
      assert.ok(await locked, "a read that times out keeps the site locked");
      assert.equal(live.size, 0, "cleared after a timed-out read");
    } finally {
      globalThis.setInterval = mockedSet;
      globalThis.clearInterval = mockedClear;
    }
  } finally {
    t.mock.timers.reset();
    q.get = real;
    console.error = quietError;
    console.info = quietInfo;
    g.forgetGateLock();
  }
});

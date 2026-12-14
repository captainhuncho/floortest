import crypto from "node:crypto";
import { q } from "./db";
import { env } from "./env";
import { WEB_IDLE_MS } from "./sessions";
import { hashToken } from "./token-hash";

/**
 * The "Coming soon" gate: with SITE_PASSWORD set and the `site_lock` switch on (Admin → Feature switches, super admin
 * only), floortest.app shows only the coming-soon page until a visitor enters the password. The pass is a cookie holding
 * a hash of the password and the lock's generation (keyed with APP_SECRET, never a fallback key), so changing the
 * password or turning the lock off and on again re-locks everyone, and the password itself never sits in a cookie.
 * No SITE_PASSWORD: the site is open whatever the switch says. The switch can't be read: the site stays locked.
 * Every caller asks `gateLock()`; nothing else decides whether the site is locked.
 */
export const GATE_COOKIE = "ft_gate";
export const GATE_DAYS = 30;

/** The password from the environment ("" on previews and when unset). Only gateLock() and the unlock form read it. */
export const gatePassword = () => (process.env.VERCEL_ENV === "preview" ? "" : (process.env.SITE_PASSWORD ?? "").trim());

/**
 * `gen` is the lock generation: "" until an admin first flips `site_lock` (so passes made before the switch existed stay
 * good), then the switch row's updated_at.
 */
export function gateToken(password = gatePassword(), gen = "") {
  return crypto.createHmac("sha256", env.secret).update(gen ? `gate:${password}:${gen}` : `gate:${password}`).digest("base64url");
}

export type GateLock = { password: string; gen: string };
type LockRead = { on: boolean; gen: string };

/**
 * How long the proxy trusts a read of the switch, and how long one read may take before it counts as failed. The read
 * waits long enough for the database to wake from sleep (Neon sleeps after 5 idle minutes): at 1.5 s a fresh server
 * meeting a sleeping database showed visitors the coming-soon page, 76 times on 20 Nov. The page behind the gate needs
 * the same database, so the wait costs nothing it wouldn't anyway.
 */
export const LOCK_CACHE_MS = 5_000;
export const LOCK_READ_TIMEOUT_MS = 6_000;
/**
 * The wait for a read with no recent good read behind it (a new server, or one idle past LOCK_LAST_GOOD_MS), where a
 * failure locks the site: a database waking from sleep took over 6 s on 7 Dec, and visitors got the coming-soon page
 * while the lock was off. Still fails closed; capped so a request never waits long on the gate. With a recent good
 * read a failure falls back to it, so those reads keep the normal wait.
 */
export const LOCK_COLD_READ_TIMEOUT_MS = 12_000;
/** A failed read is remembered this long, so an outage costs one wait at a time, not one per request. */
export const LOCK_FAIL_CACHE_MS = 1_500;
/**
 * The hard cap on how old a read may be and still count (Safety, 27 Nov). After LOCK_CACHE_MS a good read is still
 * served, with one fresh read run behind it, so requests don't wait on the database. A failed read falls back to it
 * too, so a slow moment doesn't lock out people who hold a pass. The age is counted from the last good read, so a
 * failed refresh never extends it. Older than this, or no good read yet (a new server): the request waits for a fresh
 * read, and if that fails the site is locked and no pass is good.
 */
export const LOCK_LAST_GOOD_MS = 30_000;
/**
 * A read that fails this much later than its own timeout was frozen with its server (Vercel pauses idle instances,
 * timers included): its timer fired the moment the next request woke the server (7 Dec: 46 ms into /api/health). Its
 * caller still gets the lock, but the failure isn't remembered, so the next request reads the switch again. A read
 * that fails on time (a database that is down) is remembered as before, so an outage can't cause a stampede of reads.
 */
export const LOCK_FROZEN_SLACK_MS = 2_000;
/**
 * While a read waits, a heartbeat ticks every LOCK_HEARTBEAT_MS. A gap between ticks over LOCK_FREEZE_GAP_MS means the
 * server was paused during the read, whatever its timer says: on 14 Dec a read paused part-way fired only 0.6 s late on
 * wake, inside LOCK_FROZEN_SLACK_MS, so it was remembered as a failure and the waking request met the lock.
 */
export const LOCK_HEARTBEAT_MS = 250;
export const LOCK_FREEZE_GAP_MS = 1_000;
/** The error a read rejects with when its server was paused while it waited (see LOCK_FREEZE_GAP_MS). */
class FrozenRead extends Error {}
/**
 * A cold read (no recent good read behind it, where a failure locks the site) is tried twice inside its one budget:
 * the first try gets this share of LOCK_COLD_READ_TIMEOUT_MS, the second whatever is left, and none starts with less
 * than LOCK_RETRY_MIN_MS left. Both failing still locks the site; the total never passes the cold budget (13 Dec:
 * a new server's single read ran past 12 s twice in a day while the switch was off).
 */
export const LOCK_FIRST_TRY_SHARE = 2 / 3;
export const LOCK_RETRY_MIN_MS = 2_000;
/** A generation no pass is ever made for: used when the switch can't be read, so the site stays locked for everyone. */
const UNREADABLE = "unreadable";

type LockMemory = {
  cached: { read: LockRead; at: number; ok: boolean } | null;
  lastGood: { read: LockRead; at: number } | null;
  /** One read at a time, shared by every request that arrives while it runs; `at` is when it started. */
  inflight: { epoch: number; at: number; timeout: number; read: Promise<LockRead> } | null;
  /** Bumped by forgetGateLock(): a read that started before a flip never caches the old state. */
  epoch: number;
  /** How many times the switch was read from the database (tests check reads are shared and failures cached). */
  reads: number;
  /** How many reads failed after a freeze (LOCK_FROZEN_SLACK_MS); kept so they stay visible. */
  frozen: number;
};
/**
 * Kept on globalThis, not in this module: the proxy loads its own copy of this file, and a flip in the admin action's
 * copy must clear the proxy's memory too, or a failed read there falls back to the lock before the flip (found while
 * checking e2e:site-lock on #754, 25 Nov). Same pattern as the database connection in db/client.ts.
 */
const mem: LockMemory = ((globalThis as typeof globalThis & { __floortestGateLock?: LockMemory }).__floortestGateLock ??= {
  cached: null,
  lastGood: null,
  inflight: null,
  epoch: 0,
  reads: 0,
  frozen: 0,
});
export const lockReads = () => mem.reads;
export const lockFrozenReads = () => mem.frozen;

async function readSwitch(): Promise<LockRead> {
  mem.reads++;
  const row = await q.get<{ on: number; updated_at: number | string }>("SELECT on_ AS on, updated_at FROM switches WHERE key = ?", "site_lock");
  // No row: never flipped, so it is at its initial state (on) with the first generation.
  return row ? { on: !!Number(row.on), gen: String(row.updated_at) } : { on: true, gen: "" };
}

/** Why a try failed, without its message: a database error can name the host or the query (Safety, 13 Dec). */
const failKind = (e: unknown) => (e instanceof Error && e.message === "site_lock read timed out" ? "timeout" : "error");

/**
 * The read with its budget: one try for a warm read, up to two for a cold one (LOCK_FIRST_TRY_SHARE). A try whose
 * timer fired well after its time was frozen with the server: no second try, the caller's frozen check takes it.
 * Logs durations and phase names only.
 */
async function readWithRetry(timeout: number): Promise<LockRead> {
  const started = Date.now();
  if (timeout !== LOCK_COLD_READ_TIMEOUT_MS) return readWithTimeout(timeout);
  const first = Math.round(timeout * LOCK_FIRST_TRY_SHARE);
  try {
    return await readWithTimeout(first);
  } catch (e) {
    const spent = Date.now() - started;
    const left = timeout - spent;
    if (e instanceof FrozenRead || spent > first + LOCK_FROZEN_SLACK_MS || left < LOCK_RETRY_MIN_MS) throw e;
    try {
      const r = await readWithTimeout(left);
      console.info(`[site-gate] site_lock read: first try ${failKind(e)} after ${spent} ms, second try ok after ${Date.now() - started - spent} ms`);
      return r;
    } catch (e2) {
      console.info(`[site-gate] site_lock read: first try ${failKind(e)} after ${spent} ms, second try ${failKind(e2)} after ${Date.now() - started - spent} ms`);
      throw e2;
    }
  }
}

async function readWithTimeout(timeout: number): Promise<LockRead> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let beat: ReturnType<typeof setInterval> | undefined;
  let last = Date.now();
  let widest = 0;
  const gap = () => Math.max(widest, Date.now() - last);
  try {
    return await Promise.race([
      readSwitch(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(gap() > LOCK_FREEZE_GAP_MS ? new FrozenRead("site_lock read timed out") : new Error("site_lock read timed out")), timeout);
        beat = setInterval(() => {
          widest = gap();
          last = Date.now();
        }, LOCK_HEARTBEAT_MS);
      }),
    ]);
  } catch (e) {
    // A read that failed for another reason while the server was paused is treated the same way.
    throw e instanceof FrozenRead || gap() <= LOCK_FREEZE_GAP_MS ? e : new FrozenRead(e instanceof Error ? e.message : "site_lock read failed");
  } finally {
    clearTimeout(timer);
    clearInterval(beat);
  }
}

/** How long the next read of the switch may take: longer when a failure would lock the site (no recent good read). */
export function lockReadTimeout(now = Date.now()) {
  // The normal wait only when the last good read will still count if this one fails at its timeout; a refresh that
  // could outlive it gets the cold budget, since its failure would lock the site.
  return mem.lastGood && now - mem.lastGood.at < LOCK_LAST_GOOD_MS - LOCK_READ_TIMEOUT_MS ? LOCK_READ_TIMEOUT_MS : LOCK_COLD_READ_TIMEOUT_MS;
}

function lockState(): Promise<LockRead> {
  const now = Date.now();
  const good = mem.lastGood && now - mem.lastGood.at < LOCK_LAST_GOOD_MS ? mem.lastGood.read : null;
  if (mem.cached && now - mem.cached.at < (mem.cached.ok ? LOCK_CACHE_MS : LOCK_FAIL_CACHE_MS))
    // A remembered failure counts only while the good read behind it is inside the cap.
    return Promise.resolve(mem.cached.ok ? mem.cached.read : (good ?? { on: true, gen: UNREADABLE }));
  if (good) {
    // Stale but inside the cap: answer now, refresh behind it (one at a time).
    void freshRead();
    return Promise.resolve(good);
  }
  return freshRead();
}

/** One read of the switch at a time, shared by every caller; caches a good result and remembers a failure briefly. */
function freshRead(): Promise<LockRead> {
  const started = Date.now();
  // A read older than its own timeout began before this server was paused between requests (Vercel freezes idle
  // instances, timers included). Its timer fires the moment the server wakes, so joining it failed at once and showed
  // visitors the lock while it was off (6 Dec: errors 26 ms into the request). Start a fresh read instead.
  if (mem.inflight && mem.inflight.epoch === mem.epoch && started - mem.inflight.at < mem.inflight.timeout) return mem.inflight.read;
  const mine = mem.epoch;
  const timeout = lockReadTimeout(started);
  // Only the read in charge writes the memory: one dropped as above, or by forgetGateLock(), settles quietly.
  const current = () => mine === mem.epoch && mem.inflight?.read === read;
  const read: Promise<LockRead> = readWithRetry(timeout).then(
    (r) => {
      if (current()) {
        mem.cached = { read: r, at: Date.now(), ok: true };
        mem.lastGood = { read: r, at: Date.now() };
      }
      return r;
    },
    (e) => {
      const recent = mem.lastGood && Date.now() - mem.lastGood.at < LOCK_LAST_GOOD_MS ? mem.lastGood.read : null;
      const r = recent ?? { on: true, gen: UNREADABLE };
      if (current() && (e instanceof FrozenRead || Date.now() - started > timeout + LOCK_FROZEN_SLACK_MS)) {
        // Frozen with the server: this caller still gets the fail-closed answer above, but nothing is remembered.
        mem.frozen++;
        console.info(`[site-gate] a site_lock read was frozen with the server (${Date.now() - started} ms, timeout ${timeout} ms): not remembered as a failure (frozen reads: ${mem.frozen})`);
      } else if (current()) {
        console.error(`[site-gate] couldn't read site_lock, ${recent ? "using the last good read" : "keeping the site locked"} (${failKind(e)} after ${Date.now() - started} ms)`);
        mem.cached = { read: r, at: Date.now(), ok: false };
      }
      return r;
    },
  );
  mem.inflight = { epoch: mine, at: started, timeout, read };
  void read.finally(() => {
    if (mem.inflight?.read === read) mem.inflight = null;
  });
  return read;
}

/**
 * Forgets everything read so far, so this process (the proxy's copy of this module included) sees a flip on its next
 * request (the admin action calls it; tests too). Other server instances see it once their last good read is older
 * than LOCK_CACHE_MS and a request starts the refresh behind it: usually within a few seconds, and never later than
 * LOCK_LAST_GOOD_MS (30 s), when a request waits for a fresh read. If that read fails they lock; keeping the last good
 * read inside the cap is what stops a slow database locking out pass holders (the 20 Nov lock-outs).
 */
export function forgetGateLock() {
  mem.epoch++;
  mem.cached = null;
  mem.lastGood = null;
  mem.inflight = null;
}

/** The lock in force now, or null when the site is open. */
export async function gateLock(): Promise<GateLock | null> {
  const password = gatePassword();
  if (!password) return null;
  const s = await lockState();
  return s.on ? { password, gen: s.gen } : null;
}

/** True when this cookie lets the visitor through (always true while the site is open). */
export async function hasGatePass(cookie: string | undefined, lock?: GateLock | null) {
  const l = lock === undefined ? await gateLock() : lock;
  if (!l) return true;
  if (!cookie || l.gen === UNREADABLE) return false;
  const want = Buffer.from(gateToken(l.password, l.gen));
  const got = Buffer.from(cookie);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/** How long a session check is trusted, how long one may take, and how many are remembered at once. */
export const SESSION_CACHE_MS = 5_000;
export const SESSION_READ_TIMEOUT_MS = 1_500;
export const SESSION_CACHE_MAX = 2_000;
/**
 * At most this many session checks reach the database at once; past that, a check is refused (signed out) without a
 * query, so a flood of made-up tokens can't take every database connection.
 */
export const SESSION_INFLIGHT_MAX = 16;
/** After a check fails (error or timeout), uncached checks are refused without a query for this long. */
export const SESSION_FAIL_CACHE_MS = 1_500;
/** Session tokens are 32 random bytes in base64url; anything else is not looked up at all. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** Only live sessions are remembered: made-up tokens can't fill the map or push real sessions out of it. */
const sessionCache = new Map<string, number>();
const sessionInflight = new Map<string, Promise<boolean>>();
let sessionFailedAt = 0;
let sessionReads = 0;
/** How many session checks reached the database (tests check they are shared and remembered). */
export const sessionLookups = () => sessionReads;

/**
 * True when this browser holds a live web session: the same rule as signing in on every page (`currentUser`): not
 * expired, used within WEB_IDLE_MS, the account not suspended. Signing out, "sign out everywhere" and a password change
 * delete the session row, so they count within SESSION_CACHE_MS. A failed or slow check is false (fail closed).
 */
async function hasLiveSession(token: string | undefined): Promise<boolean> {
  if (!token || !TOKEN_SHAPE.test(token)) return false;
  const hash = hashToken(token);
  const hit = sessionCache.get(hash);
  if (hit !== undefined && Date.now() - hit < SESSION_CACHE_MS) return true;
  const running = sessionInflight.get(hash);
  if (running) return running;
  if (Date.now() - sessionFailedAt < SESSION_FAIL_CACHE_MS) return false;
  if (sessionInflight.size >= SESSION_INFLIGHT_MAX) return false;
  const check = (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      sessionReads++;
      const t = Date.now();
      const row = await Promise.race([
        q.get<{ one: number }>(
          `SELECT 1 AS one FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ? AND s.kind = 'web' AND s.expires_at > ? AND COALESCE(s.last_seen_at, s.created_at) > ? AND u.suspended_at IS NULL`,
          hash,
          t,
          t - WEB_IDLE_MS,
        ),
        new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("session read timed out")), SESSION_READ_TIMEOUT_MS))),
      ]);
      const live = !!row;
      if (live) {
        if (sessionCache.size >= SESSION_CACHE_MAX) sessionCache.clear();
        sessionCache.set(hash, Date.now());
      } else {
        sessionCache.delete(hash);
      }
      return live;
    } catch (e) {
      sessionFailedAt = Date.now();
      console.error("[site-gate] couldn't check a session, treating it as signed out", e);
      return false;
    } finally {
      clearTimeout(timer);
      sessionInflight.delete(hash);
    }
  })();
  sessionInflight.set(hash, check);
  return check;
}

/** Forgets every remembered session check (tests; a re-lock doesn't need it, a session is a session). */
export function forgetSessionChecks() {
  sessionCache.clear();
  sessionInflight.clear();
  sessionFailedAt = 0;
}

/** How many live sessions are remembered now (tests check the map stays bounded and holds no made-up tokens). */
export const rememberedSessions = () => sessionCache.size;

/**
 * Whether the gate lets this request through (the proxy asks this). Open site: yes. Locked: a pass for the current
 * lock, or a live session, so signed-in people keep working when the site re-locks (owner, 14 Nov) and only signed-out
 * visitors see Coming soon. Switch unreadable (and no recent good read): no one, signed in or not.
 */
export async function gateAdmits(gateCookie: string | undefined, sessionToken: string | undefined) {
  const lock = await gateLock();
  if (!lock) return true;
  if (lock.gen === UNREADABLE) return false;
  if (await hasGatePass(gateCookie, lock)) return true;
  return hasLiveSession(sessionToken);
}

/** The pass for this lock, or null when the lock couldn't be read (no pass is good then). */
export const passFor = (l: GateLock) => (l.gen === UNREADABLE ? null : gateToken(l.password, l.gen));

/** The pass to set for this browser, or null while the site is open (or the lock can't be read). */
export async function gatePass(): Promise<string | null> {
  const l = await gateLock();
  return l ? passFor(l) : null;
}

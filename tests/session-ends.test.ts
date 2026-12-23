import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { Queryable } from "../src/lib/db";
import { testDataDir } from "./test-db";

// A throwaway local database for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-session-ends-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

async function setup(handle: string) {
  const { q } = await import("../src/lib/db");
  const appAuth = await import("../src/lib/app-auth");
  const sessions = await import("../src/lib/sessions");
  const t = Date.now();
  const me = (await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?, 'h', 'Me', ?, 'pro', 'UTC', ?, ?) RETURNING id",
    `${handle}@x.io`, handle, t, t,
  ))!.id;
  /** An app sign-in made `ago` ms ago, so two in one test never share a sign-in time. */
  const phone = async (ago: number) => {
    const tokens = await appAuth.issueAppSession(me, "Phone", t - ago);
    return { ...tokens, hash: appAuth.readAccessToken(tokens.accessToken)!.session };
  };
  const renew = async (refreshToken: string) => {
    const tokens = await appAuth.refreshAppSession(refreshToken);
    assert.ok(tokens && "accessToken" in tokens, "renewed");
    return { ...tokens, hash: appAuth.readAccessToken(tokens.accessToken)!.session };
  };
  const web = (hash: string) =>
    q.run("INSERT INTO sessions (token_hash, user_id, expires_at, created_at, kind, label, last_seen_at) VALUES (?,?,?,?,'web','',?)", hash, me, t + 86_400_000, t, t);
  const live = async () => (await q.all<{ token_hash: string }>("SELECT token_hash FROM sessions WHERE user_id = ?", me)).map((r) => r.token_hash).sort();
  const swapped = () => q.count("SELECT COUNT(*) AS n FROM app_refresh_spent WHERE user_id = ?", me);
  return { q, ...appAuth, ...sessions, me, phone, renew, web, live, swapped };
}

// The test database has one connection, so this checks the order only: waiting for another connection isn't covered.
test("one device, the app's sign-outs and ending every session take the account's row first, with a limit on waiting", async () => {
  const { q, me, phone, deviceId, endSession, endAppSession, endSessions, revokeAllSessions } = await setup("order");
  const { signOutOtherDevices } = await import("../src/lib/app-security");
  const usual = (await q.get<{ wait: string }>("SELECT current_setting('lock_timeout') AS wait"))!.wait;
  assert.notEqual(usual, "5s");
  await q.run("CREATE TABLE held_at_removal (held boolean, wait text)");
  await q.run(`CREATE FUNCTION note_held() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO held_at_removal SELECT xmax::text::bigint = txid_current(), current_setting('lock_timeout') FROM users WHERE id = OLD.user_id;
    RETURN OLD;
  END $$`);
  await q.run("CREATE TRIGGER note_held BEFORE DELETE ON sessions FOR EACH ROW EXECUTE FUNCTION note_held()");
  try {
    const ways: [string, (p: { refreshToken: string; hash: string }) => Promise<unknown>, string?][] = [
      ["one device", (p) => endSession(me, deviceId(me, p.hash))],
      ["the app's sign-out", (p) => endAppSession(p.refreshToken, me, p.hash)],
      ["all sessions", () => endSessions(me)],
      ["every way in", () => revokeAllSessions(me)],
      ["in the caller's own transaction, which keeps its own limit", () => q.tx((db) => revokeAllSessions(me, { db })), usual],
      ["other devices, from the app", (p) => signOutOtherDevices({ id: me }, p.hash)],
    ];
    for (const [name, end, wait = "5s"] of ways) {
      await q.run("DELETE FROM held_at_removal");
      await end(await phone(1_000));
      const atRemoval = await q.all<{ held: boolean; wait: string }>("SELECT held, wait FROM held_at_removal");
      assert.deepEqual(atRemoval.map((r) => ({ ...r })), [{ held: true, wait }], name);
    }
  } finally {
    await q.run("DROP TRIGGER note_held ON sessions");
    await q.run("DROP FUNCTION note_held()");
    await q.run("DROP TABLE held_at_removal");
  }
});

test("ending every way in is all or nothing", async () => {
  const { q, phone, web, live, revokeAllSessions, me } = await setup("whole");
  await phone(1_000);
  await web("whole-web");
  // Its last steps can't be written, so the first ones must not stand.
  await q.run("ALTER TABLE rate_events ADD CONSTRAINT no_new_rows CHECK (false) NOT VALID");
  try {
    await assert.rejects(revokeAllSessions(me));
  } finally {
    await q.run("ALTER TABLE rate_events DROP CONSTRAINT no_new_rows");
  }
  assert.equal((await live()).length, 2);
  assert.equal(await revokeAllSessions(me), 2);
  assert.deepEqual(await live(), []);
});

test("a swapped token sent again after every session has ended is refused and logged, and ends nothing", async () => {
  const { q, me, phone, renew, live, swapped, revokeAllSessions } = await setup("replay");
  const { POST } = await import("../src/app/api/v1/auth/refresh/route");
  const first = await phone(5_000);
  await renew(first.refreshToken);
  await revokeAllSessions(me);
  assert.deepEqual(await live(), []);
  assert.equal(await swapped(), 1, "still remembered");
  const since = await phone(1_000);
  const answer = await POST(new Request("http://localhost/api/v1/auth/refresh", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ refreshToken: first.refreshToken }),
  }));
  assert.equal(answer.status, 401);
  assert.deepEqual(await live(), [since.hash], "a sign-in made since then stays");
  const logged = await q.all<{ detail: string }>("SELECT detail FROM account_log WHERE user_id = ? AND action = 'app_token_reused'", me);
  assert.deepEqual(logged.map((r) => r.detail), ["0 app sessions ended"]);
});

test("a phone's id from before it renewed still signs out that phone, and no other", async () => {
  const { me, phone, renew, live, deviceId, endSession } = await setup("device");
  const lost = await phone(5_000);
  const mine = await phone(1_000);
  const lostNow = await renew(lost.refreshToken);
  const mineNow = await renew(mine.refreshToken);
  const other = await setup("deviceother");
  assert.equal(await endSession(other.me, deviceId(me, lost.hash)), false, "not from another account");
  assert.equal(await endSession(me, deviceId(me, mine.hash), mineNow.hash), false, "the asking phone's own old id ends nothing");
  assert.deepEqual(await live(), [lostNow.hash, mineNow.hash].sort());
  assert.equal(await endSession(me, deviceId(me, lost.hash), mineNow.hash), true);
  assert.deepEqual(await live(), [mineNow.hash]);
  assert.equal(await endSession(me, deviceId(me, lost.hash), mineNow.hash), false, "already gone");
});

test("a phone that renews while it asks is not signed out by an even older id of its own", async () => {
  const { me, phone, renew, live, deviceId, endSession } = await setup("asking");
  const lost = await phone(5_000);
  const first = await phone(1_000);
  const asking = await renew(first.refreshToken);
  const newest = await renew(asking.refreshToken);
  assert.equal(await endSession(me, deviceId(me, first.hash), asking.hash), false);
  assert.deepEqual(await live(), [lost.hash, newest.hash].sort());
  assert.equal(await endSession(me, deviceId(me, lost.hash), asking.hash), true, "another phone still can be");
  assert.deepEqual(await live(), [newest.hash]);
});

test("a reset link: the account is locked before the link is used up, and only a good link is", async () => {
  const { q, me, live, phone } = await setup("reset");
  const { consumePasswordReset, createPasswordReset } = await import("../src/lib/password-reset");
  const link = await createPasswordReset(me);
  const expired = await createPasswordReset(me);
  const { hashToken } = await import("../src/lib/token-hash");
  await q.run("UPDATE password_resets SET expires_at = ? WHERE token_hash = ?", Date.now() - 1, hashToken(expired));
  const here = await phone(1_000);
  assert.equal(await consumePasswordReset("never-issued", "a brand new long password"), null);
  assert.equal(await consumePasswordReset(expired, "a brand new long password"), null);
  assert.deepEqual(await live(), [here.hash], "a bad link changes nothing");

  const said: string[] = [];
  const tx = q.tx;
  q.tx = <T>(fn: (db: Queryable) => Promise<T>) =>
    tx<T>((db) =>
      fn({
        all: <R>(sql: string, ...args: unknown[]) => (said.push(sql), db.all<R>(sql, ...args)),
        get: <R>(sql: string, ...args: unknown[]) => (said.push(sql), db.get<R>(sql, ...args)),
        run: (sql: string, ...args: unknown[]) => (said.push(sql), db.run(sql, ...args)),
      }),
    );
  try {
    assert.equal(await consumePasswordReset(link, "a brand new long password"), me);
  } finally {
    q.tx = tx;
  }
  assert.match(said[0], /^SELECT user_id FROM password_resets WHERE token_hash = \?$/, "read without a lock");
  assert.match(said[1], /FROM users WHERE id = \? FOR NO KEY UPDATE$/);
  assert.match(said[2], /^UPDATE password_resets SET used_at/);
  assert.deepEqual(await live(), []);
  assert.equal(await consumePasswordReset(link, "another brand new password"), null, "it works once");
});

test("the app's sign-out ends its sign-in even when it renewed just before", async () => {
  const { me, phone, renew, live, endAppSession } = await setup("leave");
  const other = await phone(5_000);
  const mine = await phone(1_000);
  await renew(mine.refreshToken);
  await endAppSession(mine.refreshToken, me, mine.hash);
  assert.deepEqual(await live(), [other.hash], "the other phone stays signed in");
});

test("the two Admin actions end sessions the same way", () => {
  const src = fs.readFileSync(new URL("../src/app/admin/actions.ts", import.meta.url), "utf8");
  const body = (name: string) => {
    const from = src.indexOf(`export async function ${name}(`);
    assert.ok(from > 0, name);
    return src.slice(from, src.indexOf("\n}\n", from));
  };
  assert.match(body("signOutEverywhere"), /await endSessions\(u\.id\)/);
  assert.match(body("resetTwoFactor"), /q\.tx\(async \(db\) => \{\s*await db\.run\("UPDATE users [^]*?await endSessions\(u\.id, \{ db \}\);\s*\}\)/);
  assert.doesNotMatch(src, /DELETE FROM sessions/);
});

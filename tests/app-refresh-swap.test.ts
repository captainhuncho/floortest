import { test } from "node:test";
import assert from "node:assert/strict";
import type { Queryable } from "../src/lib/db";
import { testDataDir } from "./test-db";

// A throwaway local database for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-app-refresh-swap-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

const DAY = 24 * 3_600_000;

async function setup(handle: string) {
  const { q } = await import("../src/lib/db");
  const auth = await import("../src/lib/app-auth");
  const t = Date.now();
  const me = (await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?, 'h', 'Me', ?, 'pro', 'UTC', ?, ?) RETURNING id",
    `${handle}@x.io`, handle, t, t,
  ))!.id;
  const sessions = () => q.count("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", me);
  const spent = () => q.count("SELECT COUNT(*) AS n FROM app_refresh_spent WHERE user_id = ?", me);
  const logged = () => q.all<{ detail: string }>("SELECT detail FROM account_log WHERE user_id = ? AND action = 'app_token_reused'", me);
  return { q, ...auth, me, sessions, spent, logged };
}

test("a refresh that fails part way changes nothing: the old token still works", async () => {
  const { q, me, issueAppSession, refreshAppSession, sessions, spent, logged } = await setup("halfway");
  const first = await issueAppSession(me, "Phone");
  // Rows already there are left alone; only the new session can't be written.
  await q.run("ALTER TABLE sessions ADD CONSTRAINT no_new_app_rows CHECK (kind <> 'app') NOT VALID");
  try {
    await assert.rejects(refreshAppSession(first.refreshToken));
  } finally {
    await q.run("ALTER TABLE sessions DROP CONSTRAINT no_new_app_rows");
  }
  assert.equal(await sessions(), 1, "the sign-in is still there, and nothing new was made");
  assert.equal(await spent(), 0, "the old token isn't marked as swapped");
  assert.ok(await refreshAppSession(first.refreshToken), "the same token works on the next try");
  assert.deepEqual(await logged(), []);
});

test("a refused refresh stays refused: what it removed is not put back", async () => {
  for (const [handle, change] of [
    ["overage", "UPDATE sessions SET created_at = created_at - 91 * 86400000::bigint WHERE user_id = ?"],
    ["closed", "UPDATE users SET suspended_at = 1 WHERE id = ?"],
    ["unconfirmed", "UPDATE users SET email_verified_at = NULL WHERE id = ?"],
  ]) {
    const { q, me, issueAppSession, refreshAppSession, sessions } = await setup(handle);
    const first = await issueAppSession(me, "Phone");
    await q.run(change, me);
    assert.deepEqual(await refreshAppSession(first.refreshToken), handle === "unconfirmed" ? { needsVerify: true } : null, handle);
    assert.equal(await sessions(), 0, `${handle}: the session is gone`);
  }
  // One past its own end is refused too, and never swapped for a new one.
  const { q, me, issueAppSession, refreshAppSession, sessions, spent } = await setup("expired");
  const first = await issueAppSession(me, "Phone");
  await q.run("UPDATE sessions SET expires_at = ? WHERE user_id = ?", Date.now() - 1, me);
  assert.equal(await refreshAppSession(first.refreshToken), null);
  assert.equal(await spent(), 0);
  assert.equal(await sessions(), 1, "still the expired row alone, for the nightly clean-up");
});

// The test database has one connection, so these two run one after the other; waiting on the account is not covered here.
test("the same token sent twice at once: one gets new tokens, and that sign-in then ends", async () => {
  const { me, issueAppSession, refreshAppSession, sessions, logged } = await setup("twice");
  const first = await issueAppSession(me, "Phone");
  const answers = await Promise.all([refreshAppSession(first.refreshToken), refreshAppSession(first.refreshToken)]);
  assert.equal(answers.filter(Boolean).length, 1);
  assert.equal(await sessions(), 0);
  assert.equal((await logged()).length, 1);
});

// Checks the order and the limit on waiting. A real wait needs a second connection, so it isn't covered.
test("the account's row is locked, with a limit on waiting, before a session is removed", async () => {
  const { q, me, issueAppSession, refreshAppSession } = await setup("order");
  // Notes, at each removal, whether this transaction already holds the account's row (its xmax is then our own number).
  await q.run("CREATE TABLE held_at_removal (held boolean, wait text)");
  await q.run(`CREATE FUNCTION note_held() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO held_at_removal SELECT xmax::text::bigint = txid_current(), current_setting('lock_timeout') FROM users WHERE id = OLD.user_id;
    RETURN OLD;
  END $$`);
  await q.run("CREATE TRIGGER note_held BEFORE DELETE ON sessions FOR EACH ROW EXECUTE FUNCTION note_held()");
  const waitNow = async () => (await q.get<{ wait: string }>("SELECT current_setting('lock_timeout') AS wait"))!.wait;
  const usual = await waitNow();
  assert.notEqual(usual, "5s");
  try {
    const first = await issueAppSession(me, "Phone");
    assert.ok(await refreshAppSession(first.refreshToken), "a live token");
    assert.equal(await refreshAppSession(first.refreshToken), null, "the same one, back again");
    const atRemoval = await q.all<{ held: boolean; wait: string }>("SELECT held, wait FROM held_at_removal");
    assert.deepEqual(atRemoval.map((r) => ({ ...r })), [{ held: true, wait: "5s" }, { held: true, wait: "5s" }]);
    assert.equal(await waitNow(), usual, "the limit ends with the transaction");
  } finally {
    await q.run("DROP TRIGGER note_held ON sessions");
    await q.run("DROP FUNCTION note_held()");
    await q.run("DROP TABLE held_at_removal");
  }
});

test("the isolation level is set first, then the limit on waiting, then the account is locked, then a session is removed", async () => {
  const { q, me, issueAppSession, refreshAppSession } = await setup("steps");
  const first = await issueAppSession(me, "Phone");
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
    assert.ok(await refreshAppSession(first.refreshToken));
  } finally {
    q.tx = tx;
  }
  const at = (what: RegExp) => said.findIndex((sql) => what.test(sql));
  assert.equal(at(/^SET TRANSACTION ISOLATION LEVEL READ COMMITTED$/), 0);
  assert.equal(at(/set_config\('lock_timeout'/), 1);
  const locked = at(/FROM users WHERE id = \? FOR NO KEY UPDATE$/);
  assert.ok(locked > 1);
  assert.ok(at(/^DELETE FROM sessions/) > locked);
});

test("the account log says how long before a returned token the newest one was made, and nothing more", async () => {
  for (const [handle, before, words] of [
    ["seconds", 40_000, /^1 app session ended, renewed 4\d sec before$/],
    ["minutes", 12 * 60_000 + 5_000, /^1 app session ended, renewed 12 min before$/],
    ["hours", 3 * 3_600_000 + 5_000, /^1 app session ended, renewed 3 h before$/],
    ["days", 2 * DAY + 5_000, /^1 app session ended, renewed 2 d before$/],
  ] as const) {
    const { q, me, issueAppSession, refreshAppSession, logged } = await setup(handle);
    const first = await issueAppSession(me, "Phone");
    assert.ok(await refreshAppSession(first.refreshToken));
    await q.run("UPDATE sessions SET last_seen_at = last_seen_at - ? WHERE user_id = ?", before, me);
    assert.equal(await refreshAppSession(first.refreshToken), null);
    const [entry, ...more] = await logged();
    assert.match(entry.detail, words);
    assert.equal(more.length, 0);
  }
});

test("an app session's time is set when it is made: using it doesn't move it", async () => {
  const { q, me, issueAppSession, appUser, appUserAgreed } = await setup("steady");
  const made = await issueAppSession(me, "Phone");
  const at = Date.now() - 5 * 3_600_000;
  await q.run("UPDATE sessions SET last_seen_at = ? WHERE user_id = ?", at, me);
  const req = new Request("http://localhost/api/v1/me", { headers: { authorization: `Bearer ${made.accessToken}` } });
  assert.equal((await appUser(req))?.id, me, "the request is accepted");
  await appUserAgreed(req);
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(Number((await q.get<{ last_seen_at: number }>("SELECT last_seen_at FROM sessions WHERE user_id = ?", me))!.last_seen_at), at);
});

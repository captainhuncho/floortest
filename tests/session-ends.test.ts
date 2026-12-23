import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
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
test("every way of ending a session takes the account's row first", async () => {
  const { q, me, phone, deviceId, endSession, endAppSession, endSessions, revokeAllSessions } = await setup("order");
  await q.run("CREATE TABLE held_at_removal (held boolean)");
  await q.run(`CREATE FUNCTION note_held() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO held_at_removal SELECT xmax::text::bigint = txid_current() FROM users WHERE id = OLD.user_id;
    RETURN OLD;
  END $$`);
  await q.run("CREATE TRIGGER note_held BEFORE DELETE ON sessions FOR EACH ROW EXECUTE FUNCTION note_held()");
  try {
    const ways: [string, (p: { refreshToken: string; hash: string }) => Promise<unknown>][] = [
      ["one device", (p) => endSession(me, deviceId(me, p.hash))],
      ["the app's sign-out", (p) => endAppSession(p.refreshToken, me, p.hash)],
      ["all sessions", () => endSessions(me)],
      ["every way in", () => revokeAllSessions(me)],
    ];
    for (const [name, end] of ways) {
      await q.run("DELETE FROM held_at_removal");
      await end(await phone(1_000));
      assert.deepEqual((await q.all<{ held: boolean }>("SELECT held FROM held_at_removal")).map((r) => r.held), [true], name);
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

test("swapped tokens are forgotten when no session is kept, and only then", async () => {
  const { me, phone, renew, web, live, swapped, revokeAllSessions } = await setup("forget");
  const other = await setup("forgetother");
  await other.renew((await other.phone(1_000)).refreshToken);
  await renew((await phone(1_000)).refreshToken);
  await web("forget-web");
  await revokeAllSessions(me, { keep: "forget-web" });
  assert.deepEqual(await live(), ["forget-web"]);
  assert.equal(await swapped(), 1);
  await revokeAllSessions(me);
  assert.deepEqual(await live(), []);
  assert.equal(await swapped(), 0);
  assert.equal(await other.swapped(), 1, "another account's are left alone");
  assert.equal((await other.live()).length, 1);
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

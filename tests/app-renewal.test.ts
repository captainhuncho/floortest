import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { Queryable } from "../src/lib/db";
// Gives server code the server build of next/navigation, as Next's bundler does.
import "./request-scope";
import { testDataDir } from "./test-db";

// A throwaway local database for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-app-renewal-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const newId = () => crypto.randomBytes(32).toString("base64url");

async function setup(handle: string) {
  const { q } = await import("../src/lib/db");
  const auth = await import("../src/lib/app-auth");
  const sessions = await import("../src/lib/sessions");
  const { hashToken } = await import("../src/lib/token-hash");
  const t = Date.now();
  const me = (await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?, 'h', 'Me', ?, 'pro', 'UTC', ?, ?) RETURNING id",
    `${handle}@x.io`, handle, t, t,
  ))!.id;
  type Tokens = Awaited<ReturnType<typeof auth.issueAppSession>>;
  /** Renews and expects new tokens. */
  const renew = async (refreshToken: string, retryId?: unknown): Promise<Tokens> => {
    const r = await auth.refreshAppSession(refreshToken, retryId);
    assert.ok(r && "refreshToken" in r, "renewed");
    return r;
  };
  const asks = (accessToken: string) => new Request("http://localhost/api/v1/me", { headers: { authorization: `Bearer ${accessToken}` } });
  const uses = async (tokens: Tokens) => (await auth.appUser(asks(tokens.accessToken)))?.id ?? null;
  const live = async () => (await q.all<{ token_hash: string }>("SELECT token_hash FROM sessions WHERE user_id = ? AND kind = 'app'", me)).map((r) => r.token_hash);
  const logged = async (action: string) => (await q.all<{ detail: string }>("SELECT detail FROM account_log WHERE user_id = ? AND action = ?", me, action)).map((r) => r.detail);
  const remembered = (refreshToken: string) =>
    q.get<{ retry_hash: string | null; next_hash: string | null; first_swapped_at: number | null; recoveries: number | null }>(
      "SELECT retry_hash, next_hash, first_swapped_at, recoveries FROM app_refresh_spent WHERE token_hash = ?", hashToken(refreshToken));
  /** A sign-in renewed once: the tokens before and after, and the id that was sent. */
  const unanswered = async (signedInAt = t) => {
    const old = await auth.issueAppSession(me, "Phone", signedInAt);
    const id = newId();
    return { old, id, next: await renew(old.refreshToken, id) };
  };
  return { q, ...auth, ...sessions, hashToken, me, renew, uses, asks, live, logged, remembered, unanswered };
}

test("a renewal sent again, and the person's other devices", async () => {
  const s = await setup("again");
  const tablet = await s.issueAppSession(s.me, "Tablet", Date.now() - DAY);
  const { old, id, next } = await s.unanswered();
  const signedIn = (await s.q.get<{ created_at: number }>("SELECT created_at FROM sessions WHERE token_hash = ?", s.hashToken(next.refreshToken)))!.created_at;

  const got = await s.renew(old.refreshToken, id);
  assert.notEqual(got.refreshToken, next.refreshToken);
  assert.deepEqual(Object.keys(got).sort(), Object.keys(next).sort(), "the same answer as any renewal");
  const row = (await s.q.get<{ created_at: number; label: string }>("SELECT created_at, label FROM sessions WHERE token_hash = ?", s.hashToken(got.refreshToken)))!;
  assert.deepEqual({ ...row }, { created_at: signedIn, label: "Phone" }, "the first sign-in time and the device name carry over");
  assert.equal(await s.uses(next), null, "the earlier access token");
  assert.equal(await s.uses(got), s.me);
  assert.equal(await s.uses(tablet), s.me);
  assert.equal((await s.live()).length, 2);

  assert.deepEqual(await s.logged("app_renewed_again"), [""], "one line, with no detail");
  assert.deepEqual(await s.logged("app_token_reused"), []);
  const { AUDIT_LABELS, PERSONAL_ACTIONS } = await import("../src/lib/audit");
  assert.equal(AUDIT_LABELS.app_renewed_again, "app session renewed again");
  assert.ok(PERSONAL_ACTIONS.includes("app_renewed_again"), "never shown to teammates");
});

test("repeats, one after another", async () => {
  const s = await setup("several");
  const { old, id } = await s.unanswered();
  for (let i = 1; i <= s.RETRY_MAX; i++) {
    await s.renew(old.refreshToken, id);
    assert.equal((await s.remembered(old.refreshToken))!.recoveries, i);
    assert.equal((await s.live()).length, 1);
  }
  assert.equal(s.RETRY_MAX, 3);
  assert.equal(await s.refreshAppSession(old.refreshToken, id), null);
  assert.deepEqual(await s.live(), []);
  assert.equal((await s.logged("app_token_reused")).length, 1);
});

test("repeats over time", async () => {
  const s = await setup("later");
  assert.equal(s.RETRY_MS, 72 * HOUR);
  const { old, id } = await s.unanswered();
  const back = (ms: number) => s.q.run("UPDATE app_refresh_spent SET first_swapped_at = first_swapped_at - ? WHERE token_hash = ?", ms, s.hashToken(old.refreshToken));
  await back(71 * HOUR);
  const before = (await s.remembered(old.refreshToken))!.first_swapped_at;
  await s.renew(old.refreshToken, id);
  assert.equal((await s.remembered(old.refreshToken))!.first_swapped_at, before);
  await back(HOUR);
  assert.equal(await s.refreshAppSession(old.refreshToken, id), null);
  assert.deepEqual(await s.live(), []);
});

test("repeats with other ids", async () => {
  const s = await setup("ids");
  const wrong: [string, (id: string) => unknown][] = [
    ["missing", () => undefined], ["null", () => null], ["empty", () => ""], ["another one", () => newId()], ["a number", () => 7],
    ["in a list", (id) => [id]], ["in an object", (id) => ({ id })], ["too long", (id) => `${id}A`], ["too short", (id) => id.slice(1)],
    ["with a line end", (id) => `${id}\n`], ["very long", (id) => id.repeat(5000)],
  ];
  for (const [name, change] of wrong) {
    const { old, id } = await s.unanswered();
    assert.equal(await s.refreshAppSession(old.refreshToken, change(id)), null, name);
    assert.deepEqual(await s.live(), [], name);
  }
  assert.equal((await s.logged("app_token_reused")).length, wrong.length);
  assert.deepEqual(await s.logged("app_renewed_again"), []);
});

test("first renewals without an id, and refused ones", async () => {
  const s = await setup("first");
  const empty = { retry_hash: null, next_hash: null, first_swapped_at: null, recoveries: null };
  for (const sent of [undefined, "not-an-id", 7]) {
    const old = await s.issueAppSession(s.me, "Phone");
    await s.renew(old.refreshToken, sent);
    assert.deepEqual({ ...(await s.remembered(old.refreshToken)) }, empty);
    assert.equal(await s.refreshAppSession(old.refreshToken, typeof sent === "string" ? sent : newId()), null);
    assert.deepEqual(await s.live(), []);
  }
  for (const [handle, change] of [
    ["firstage", "UPDATE sessions SET created_at = created_at - 91 * 86400000::bigint WHERE user_id = ?"],
    ["firstclosed", "UPDATE users SET suspended_at = 1 WHERE id = ?"],
    ["firstopen", "UPDATE users SET email_verified_at = NULL WHERE id = ?"],
  ]) {
    const r = await setup(handle);
    const old = await r.issueAppSession(r.me, "Phone");
    await r.q.run(change, r.me);
    const id = newId();
    const refused = await r.refreshAppSession(old.refreshToken, id);
    assert.ok(!refused || "needsVerify" in refused, handle);
    assert.deepEqual({ ...(await r.remembered(old.refreshToken)) }, empty, handle);
    await r.q.run("UPDATE users SET suspended_at = NULL, email_verified_at = 1 WHERE id = ?", r.me);
    assert.equal(await r.refreshAppSession(old.refreshToken, id), null, handle);
    assert.deepEqual(await r.live(), [], handle);
  }
});

test("only hashes are kept", async () => {
  const s = await setup("hashes");
  const { old, id, next } = await s.unanswered();
  const got = await s.renew(old.refreshToken, id);
  const kept = JSON.stringify([
    await s.q.all("SELECT * FROM app_refresh_spent WHERE user_id = ?", s.me),
    await s.q.all("SELECT * FROM sessions WHERE user_id = ?", s.me),
    await s.q.all("SELECT * FROM account_log WHERE user_id = ?", s.me),
  ]);
  for (const secret of [old.refreshToken, next.refreshToken, got.refreshToken, id]) assert.ok(!kept.includes(secret));
});

test("a repeat later in a sign-in's life", async () => {
  const s = await setup("used");
  const used = await s.unanswered();
  assert.equal(await s.uses(used.next), s.me);
  assert.equal(await s.refreshAppSession(used.old.refreshToken, used.id), null);
  assert.deepEqual(await s.live(), []);

  const renewed = await s.unanswered();
  await s.renew(renewed.next.refreshToken, newId());
  assert.equal(await s.refreshAppSession(renewed.old.refreshToken, renewed.id), null);
  assert.deepEqual(await s.live(), []);
});

test("tokens from before a repeat", async () => {
  const s = await setup("replaced");
  for (const withId of [false, true]) {
    const { old, id, next } = await s.unanswered();
    const got = await s.renew(old.refreshToken, id);
    assert.equal(await s.refreshAppSession(next.refreshToken, withId ? id : undefined), null);
    assert.equal(await s.uses(got), null);
    assert.deepEqual(await s.live(), []);
  }
});

test("a session's first requests, and the ones after", async () => {
  const s = await setup("mark");
  const made = await s.issueAppSession(s.me, "Phone");
  await s.q.run("CREATE TABLE session_writes (n int)");
  await s.q.run("CREATE FUNCTION note_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO session_writes VALUES (1); RETURN NEW; END $$");
  await s.q.run("CREATE TRIGGER note_write BEFORE UPDATE ON sessions FOR EACH ROW EXECUTE FUNCTION note_write()");
  const writes = () => s.q.count("SELECT COUNT(*) AS n FROM session_writes");
  try {
    assert.deepEqual(await Promise.all([s.uses(made), s.uses(made)]), [s.me, s.me]);
    assert.equal(await writes(), 1);
    assert.equal(await s.uses(made), s.me);
    assert.equal(await writes(), 1);
    const user = await s.appUser(s.asks(made.accessToken));
    assert.ok(user && !("first_used_at" in user), "the mark stays out of the account handed to the routes");
  } finally {
    await s.q.run("DROP TRIGGER note_write ON sessions");
    await s.q.run("DROP FUNCTION note_write()");
    await s.q.run("DROP TABLE session_writes");
  }
});

test("a session that changes during its first request", async () => {
  const s = await setup("between");
  const run = s.q.run;
  const justBefore = async (first: (sql: string, args: unknown[]) => Promise<unknown>, work: () => Promise<unknown>) => {
    s.q.run = async (sql, ...args) => {
      if (sql.startsWith("UPDATE sessions SET first_used_at")) await first(sql, args);
      return run(sql, ...args);
    };
    try {
      return await work();
    } finally {
      s.q.run = run;
    }
  };
  const ended = await s.issueAppSession(s.me, "Phone");
  assert.equal(await justBefore(() => run("DELETE FROM sessions WHERE user_id = ?", s.me), () => s.uses(ended)), null);
  const marked = await s.issueAppSession(s.me, "Phone");
  assert.equal(await justBefore((sql, args) => run(sql, ...args), () => s.uses(marked)), s.me);
});

test("a fault is never answered as signed out: the request fails and the tokens still stand", async () => {
  const s = await setup("faults");
  const { appPerson } = await import("../src/lib/app-desk");
  const { POST } = await import("../src/app/api/v1/auth/refresh/route");
  const { old, id, next } = await s.unanswered();
  await s.q.run("ALTER TABLE sessions ADD CONSTRAINT never_marked CHECK (first_used_at IS NULL) NOT VALID");
  try {
    await assert.rejects(s.uses(next));
    await assert.rejects(appPerson(s.asks(next.accessToken)), "thrown through the check the routes use");
  } finally {
    await s.q.run("ALTER TABLE sessions DROP CONSTRAINT never_marked");
  }
  const post = () => POST(new Request("http://localhost/api/v1/auth/refresh", { method: "POST", body: JSON.stringify({ refreshToken: old.refreshToken, retryId: id }) }));
  const tx = s.q.tx;
  s.q.tx = <T>(fn: (db: Queryable) => Promise<T>) =>
    tx<T>((db) =>
      fn({
        ...db,
        get: <R>(sql: string, ...args: unknown[]) =>
          sql.includes("FOR NO KEY UPDATE") ? Promise.reject(Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" })) : db.get<R>(sql, ...args),
      }),
    );
  try {
    await assert.rejects(post(), /lock timeout/);
  } finally {
    s.q.tx = tx;
  }
  const res = await post();
  assert.equal(res.status, 200, "the same repeat works once the fault is over");
  assert.deepEqual(Object.keys(await res.json()).sort(), ["accessToken", "expiresIn", "refreshToken"]);
});

test("the route: a refusal looks the same whatever the reason, and the id is never sent back", async () => {
  const s = await setup("route");
  const { POST } = await import("../src/app/api/v1/auth/refresh/route");
  const post = async (body: unknown) => {
    const res = await POST(new Request("http://localhost/api/v1/auth/refresh", { method: "POST", body: JSON.stringify(body) }));
    return { status: res.status, text: await res.text() };
  };
  const unknown = await post({ refreshToken: "never-issued", retryId: newId() });
  assert.equal(unknown.status, 401);
  const a = await s.unanswered();
  assert.deepEqual(await post({ refreshToken: a.old.refreshToken, retryId: newId() }), unknown);
  const b = await s.unanswered();
  assert.equal(await s.uses(b.next), s.me);
  assert.deepEqual(await post({ refreshToken: b.old.refreshToken, retryId: b.id }), unknown);
  const c = await s.issueAppSession(s.me, "Phone");
  const id = newId();
  const first = await post({ refreshToken: c.refreshToken, retryId: id });
  assert.equal(first.status, 200);
  assert.ok(!first.text.includes(id));
});

test("a repeat after each way of signing out", async () => {
  const ways: [string, (s: Awaited<ReturnType<typeof setup>>, u: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["unanswered"]>>) => Promise<unknown>][] = [
    ["the app's sign-out", (s, u) => s.refreshAppSession(u.old.refreshToken)],
    ["one device", (s, u) => s.endSession(s.me, s.deviceId(s.me, s.hashToken(u.next.refreshToken)))],
    ["one device, by the id it had before", (s, u) => s.endSession(s.me, s.deviceId(s.me, s.hashToken(u.old.refreshToken)))],
    ["other devices", (s) => s.revokeAllSessions(s.me, { keep: "the-asking-browser" })],
    ["a password change or reset", (s) => s.revokeAllSessions(s.me)],
    ["every session", (s) => s.endSessions(s.me)],
  ];
  for (const [i, [name, end]] of ways.entries()) {
    const s = await setup(`ended${i}`);
    const u = await s.unanswered();
    await end(s, u);
    assert.deepEqual(await s.live(), [], name);
    assert.equal(await s.refreshAppSession(u.old.refreshToken, u.id), null, name);
    assert.deepEqual(await s.live(), [], name);
    assert.deepEqual(await s.logged("app_renewed_again"), [], name);
  }
});

test("signing out a device by an earlier id", async () => {
  const s = await setup("device");
  const { old, id, next } = await s.unanswered();
  await s.renew(old.refreshToken, id);
  assert.equal(await s.endSession(s.me, s.deviceId(s.me, s.hashToken(next.refreshToken))), true);
  assert.deepEqual(await s.live(), []);
});

test("a repeat for an account that has changed", async () => {
  for (const [handle, change, answer] of [
    ["thenclosed", ["UPDATE users SET suspended_at = 1 WHERE id = ?"], null],
    ["thenopen", ["UPDATE users SET email_verified_at = NULL WHERE id = ?"], { needsVerify: true }],
    // Only the first sign-in moves back, so it is the 90 days that refuse and not the row's own end.
    ["thenage", ["UPDATE sessions SET created_at = created_at - 91 * 86400000::bigint WHERE user_id = ?", "UPDATE app_refresh_spent SET signed_in_at = signed_in_at - 91 * 86400000::bigint WHERE user_id = ?"], null],
  ] as const) {
    const s = await setup(handle);
    const { old, id } = await s.unanswered();
    for (const sql of change) await s.q.run(sql, s.me);
    assert.deepEqual(await s.refreshAppSession(old.refreshToken, id), answer, handle);
    assert.deepEqual(await s.live(), [], handle);
    assert.deepEqual(await s.logged("app_renewed_again"), [], handle);
    await s.q.run("UPDATE users SET suspended_at = NULL, email_verified_at = 1 WHERE id = ?", s.me);
    assert.equal(await s.refreshAppSession(old.refreshToken, id), null, `${handle}: not put back`);
  }
});

test("a token that has expired or been cleaned up", async () => {
  const s = await setup("cleaned");
  const past = await s.unanswered();
  await s.q.run("UPDATE app_refresh_spent SET expires_at = ? WHERE token_hash = ?", Date.now() - 1, s.hashToken(past.old.refreshToken));
  assert.equal(await s.refreshAppSession(past.old.refreshToken, past.id), null);
  assert.deepEqual(await s.live(), []);

  const gone = await s.unanswered();
  await s.q.run("DELETE FROM app_refresh_spent WHERE token_hash = ?", s.hashToken(gone.old.refreshToken));
  assert.equal(await s.refreshAppSession(gone.old.refreshToken, gone.id), null);
  assert.deepEqual(await s.live(), [s.hashToken(gone.next.refreshToken)], "an unknown token changes nothing");
});

test("a repeat that fails part way changes nothing and can be sent again", async () => {
  const s = await setup("partway");
  const { old, id, next } = await s.unanswered();
  await s.q.run("ALTER TABLE sessions ADD CONSTRAINT no_new_app_rows CHECK (kind <> 'app') NOT VALID");
  try {
    await assert.rejects(s.refreshAppSession(old.refreshToken, id));
  } finally {
    await s.q.run("ALTER TABLE sessions DROP CONSTRAINT no_new_app_rows");
  }
  assert.deepEqual(await s.live(), [s.hashToken(next.refreshToken)]);
  assert.equal((await s.remembered(old.refreshToken))!.recoveries, 0);
  await s.renew(old.refreshToken, id);
});

// One connection here, so these run one after the other; waiting on the account isn't covered.
test("two repeats at the same moment", async () => {
  const s = await setup("both");
  const { old, id } = await s.unanswered();
  const answers = await Promise.all([s.refreshAppSession(old.refreshToken, id), s.refreshAppSession(old.refreshToken, id)]);
  assert.equal(answers.filter(Boolean).length, 2);
  assert.equal((await s.live()).length, 1);
  assert.equal((await s.remembered(old.refreshToken))!.recoveries, 2);
});

test("a session transaction sets its own isolation level, whatever the database's default", async () => {
  const s = await setup("level");
  const level = "SELECT current_setting('transaction_isolation') AS level";
  await s.q.run("SET default_transaction_isolation = 'serializable'");
  try {
    assert.equal((await s.q.get<{ level: string }>(level))!.level, "serializable");
    assert.equal((await s.sessionTx((db) => db.get<{ level: string }>(level)))!.level, "read committed");
  } finally {
    await s.q.run("RESET default_transaction_isolation");
  }
});

test("only the shared check accepts an access token", () => {
  // Each of these goes through appUser, by itself or by appDesk or settingsUser, before it does anything. A new one must too.
  const files = execFileSync("git", ["grep", "-lE", "readAccessToken\\(|bearerSession\\(", "--", "src"], { encoding: "utf8" }).trim().split("\n").sort();
  const unchecked = files.filter((f) => !/await (appUser|appDesk|settingsUser)\(req/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(unchecked, ["src/lib/app-security.ts"], "holds the helper and makes tokens, accepts none itself");
});

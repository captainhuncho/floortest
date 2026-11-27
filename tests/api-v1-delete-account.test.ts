import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Delete account from the app (board #122): the same rules as Settings on the website. DELETE FLOORTEST typed, the
// two-step code when it's on, no password; only the caller's own account; every session ends at once; 14 days to restore.
process.env.DATA_DIR = testDataDir("ft-v1-delete-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

let n = 0;
async function person(twoStepSecret: string | null = null) {
  const { q, now } = await import("../src/lib/db");
  const { sealSecret } = await import("../src/lib/totp");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { createSession } = await import("../src/lib/auth");
  n++;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_secret, totp_enabled_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?, ?, ?) RETURNING id",
    `appdel${n}@example.test`, `Del ${n}`, `appdel${n}`, now(), now(),
    twoStepSecret ? sealSecret(twoStepSecret, process.env.APP_SECRET!) : null, twoStepSecret ? now() : null,
  ))!.id);
  const tokens = await issueAppSession(id, "test");
  await inRequest(new Map(), "203.0.113.50", () => createSession(id));
  const requested = async () => (await q.get<{ t: number | null }>("SELECT deletion_requested_at AS t FROM users WHERE id = ?", id))!.t;
  const sessions = async () => Number((await q.get<{ c: number }>("SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?", id))!.c);
  return { id, ...tokens, requested, sessions };
}

const call = async (handler: (r: Request) => Promise<Response>, route: string, token: string | null, data?: Record<string, unknown>) => {
  const res = (await inRequest(new Map(), "203.0.113.50", () =>
    handler(new Request(`http://localhost${route}`, {
      method: data ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: data ? JSON.stringify(data) : undefined,
    })),
  )).answer as Response;
  return { status: res.status, json: await res.json() };
};
const del = async (token: string | null, data: Record<string, unknown>) => call((await import("../src/app/api/v1/me/delete/route")).POST, "/api/v1/me/delete", token, data);

test("signed out gets 401 and nothing is deleted", async () => {
  assert.equal((await del(null, { confirm: "DELETE FLOORTEST" })).status, 401);
  assert.equal((await del("1.bad.token.x", { confirm: "DELETE FLOORTEST" })).status, 401);
});

test("a wrong phrase deletes nothing", async () => {
  const a = await person();
  for (const confirm of ["", "delete floortest", "DELETE", "DELETE FLOORTEST!"]) {
    const r = await del(a.accessToken, { confirm });
    assert.equal(r.status, 400, `refused: "${confirm}"`);
  }
  assert.equal(await a.requested(), null);
  assert.equal(await a.sessions(), 2, "sessions untouched");
});

test("A's token deletes only A, whatever the body names", async () => {
  const a = await person();
  const b = await person();
  const r = await del(a.accessToken, { confirm: "DELETE FLOORTEST", userId: b.id, id: b.id });
  assert.equal(r.status, 200);
  assert.ok(await a.requested(), "A is deleted");
  assert.equal(await b.requested(), null, "B is untouched");
  assert.equal(await b.sessions(), 2, "B's sessions untouched");
});

test("with two-step on, a missing or wrong code deletes nothing; the right code deletes", async () => {
  const { newTotpSecret, totpCode, currentStep } = await import("../src/lib/totp");
  const secret = newTotpSecret();
  const a = await person(secret);
  const missing = await del(a.accessToken, { confirm: "DELETE FLOORTEST" });
  assert.equal(missing.status, 403);
  assert.equal(missing.json.needsCode, true);
  assert.equal((await del(a.accessToken, { confirm: "DELETE FLOORTEST", code: "000000" })).status, 403);
  assert.equal(await a.requested(), null, "still on");
  const ok = await del(a.accessToken, { confirm: "DELETE FLOORTEST", code: totpCode(secret, currentStep()) });
  assert.equal(ok.status, 200);
  assert.ok(await a.requested());
});

test("after delete every session is gone, the token and refresh are refused, and restore works inside 14 days", async () => {
  const { UNDO_MS, issueRestoreTicket, restoreWithTicket } = await import("../src/lib/account-deletion");
  const a = await person();
  const before = Date.now();
  const r = await del(a.accessToken, { confirm: "DELETE FLOORTEST" });
  assert.equal(r.status, 200);
  assert.equal(r.json.deleted, true);
  assert.ok(r.json.restoreUntil >= before + UNDO_MS, "14 days to restore");
  assert.equal(await a.sessions(), 0, "web and app sessions deleted");
  const me = await call((await import("../src/app/api/v1/me/route")).GET, "/api/v1/me", a.accessToken);
  assert.equal(me.status, 401, "the access token in memory no longer works");
  const refresh = await call((await import("../src/app/api/v1/auth/refresh/route")).POST, "/api/v1/auth/refresh", null, { refreshToken: a.refreshToken });
  assert.equal(refresh.status, 401, "refresh refused");
  assert.equal(await restoreWithTicket(await issueRestoreTicket(a.id)), a.id, "the website's restore still works");
  assert.equal(await a.requested(), null, "restored");
});

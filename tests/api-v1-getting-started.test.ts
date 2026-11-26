import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's getting-started card (board #122): the same five steps and rules as the web card, for the signed-in
// person's own account only, and "link shared" marks only the caller.
process.env.DATA_DIR = testDataDir("ft-v1-getting-started-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

let n = 0;
async function user({ agreed = true, createdAt }: { agreed?: boolean; createdAt?: number } = {}) {
  const { q, now } = await import("../src/lib/db");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { currentTerms, recordAcceptance } = await import("../src/lib/terms-record");
  n++;
  const email = `start${n}@example.test`;
  const id = Number(
    (await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?) RETURNING id",
      email,
      `Start ${n}`,
      `startuser${n}`,
      createdAt ?? now(),
      now(),
    ))!.id,
  );
  if (agreed) await recordAcceptance({ userId: id, email }, `Start ${n}`, await currentTerms());
  const { accessToken } = await issueAppSession(id, "test");
  return { id, token: accessToken };
}

const call = async (handler: (r: Request) => Promise<Response>, route: string, token: string | null, method = "GET") =>
  (
    await inRequest(new Map(), "203.0.113.41", async () =>
      handler(new Request(`http://localhost${route}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {} })),
    )
  ).answer as Response;

const routes = async () => ({
  start: await import("../src/app/api/v1/getting-started/route"),
  shared: await import("../src/app/api/v1/link-shared/route"),
});

const sharedAt = async (id: number) => {
  const { q } = await import("../src/lib/db");
  return (await q.get<{ link_shared_at: number | null }>("SELECT link_shared_at FROM users WHERE id = ?", id))!.link_shared_at;
};

test("signed out gets 401 from both routes", async () => {
  const { start, shared } = await routes();
  assert.equal((await call(start.GET, "/api/v1/getting-started", null)).status, 401);
  assert.equal((await call(shared.POST, "/api/v1/link-shared", null, "POST")).status, 401);
  assert.equal((await call(start.GET, "/api/v1/getting-started", "1.bad.token.x")).status, 401);
});

test("before the Terms are ticked both routes answer 403 termsNeeded and nothing is marked", async () => {
  const { start, shared } = await routes();
  const u = await user({ agreed: false });
  for (const res of [await call(start.GET, "/api/v1/getting-started", u.token), await call(shared.POST, "/api/v1/link-shared", u.token, "POST")]) {
    assert.equal(res.status, 403);
    assert.equal((await res.json()).termsNeeded, true);
  }
  assert.equal(await sharedAt(u.id), null);
});

test("the steps carry only id, done, label and hint", async () => {
  const { start } = await routes();
  const u = await user();
  const res = await call(start.GET, "/api/v1/getting-started", u.token);
  assert.equal(res.status, 200);
  const { steps } = await res.json();
  assert.deepEqual(
    steps.map((s: { id: string }) => s.id),
    ["profile", "share", "track", "decide", "twostep"],
  );
  for (const s of steps) assert.deepEqual(Object.keys(s).sort(), ["done", "hint", "id", "label"]);
  assert.equal(steps.every((s: { done: boolean }) => s.done === false), true);
});

test("link shared marks the caller only, once, and A can't see or mark B's", async () => {
  const { start, shared } = await routes();
  const a = await user();
  const b = await user();
  const ok = await call(shared.POST, "/api/v1/link-shared", a.token, "POST");
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { done: true });
  const first = await sharedAt(a.id);
  assert.ok(first, "A is marked");
  assert.equal(await sharedAt(b.id), null, "B is untouched");

  await call(shared.POST, "/api/v1/link-shared", a.token, "POST");
  assert.equal(await sharedAt(a.id), first, "a second share keeps the first time");

  const share = async (token: string) =>
    ((await (await call(start.GET, "/api/v1/getting-started", token)).json()).steps as { id: string; done: boolean }[]).find((s) => s.id === "share")!.done;
  assert.equal(await share(a.token), true);
  assert.equal(await share(b.token), false, "B's card is B's own");
});

test("the card is gone once hidden or 30 days after sign-up", async () => {
  const { q, now } = await import("../src/lib/db");
  const { start } = await routes();
  const hidden = await user();
  await q.run("UPDATE users SET onboarding_dismissed_at = ? WHERE id = ?", now(), hidden.id);
  assert.deepEqual(await (await call(start.GET, "/api/v1/getting-started", hidden.token)).json(), { steps: null });
  const old = await user({ createdAt: now() - 31 * 86_400_000 });
  assert.deepEqual(await (await call(start.GET, "/api/v1/getting-started", old.token)).json(), { steps: null });
});

test("link shared is rate limited per person", async () => {
  const { shared } = await routes();
  const u = await user();
  let last = 0;
  for (let i = 0; i < 31; i++) last = (await call(shared.POST, "/api/v1/link-shared", u.token, "POST")).status;
  assert.equal(last, 429);
});

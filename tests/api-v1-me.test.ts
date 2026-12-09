import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's Welcome back screen (board #160) shows when the signed-in person joined: their own account's date only.
process.env.DATA_DIR = testDataDir("ft-api-v1-me-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

async function user(n: number, createdAt: number) {
  const { q, now } = await import("../src/lib/db");
  const id = (await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?) RETURNING id",
    `me${n}@example.test`,
    `Me ${n}`,
    `meuser${n}`,
    createdAt,
    now(),
  ))!.id;
  return Number(id);
}

const call = async (token: string, init: RequestInit = {}, route = "/api/v1/me") =>
  new Request(`http://localhost${route}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.41", fn)).answer as Response;

test("GET /api/v1/me gives the signed-in person's own joined time in ms, not anyone else's", async () => {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const me = await import("../src/app/api/v1/me/route");
  const terms = await import("../src/app/api/v1/terms/route");
  const aJoined = Date.UTC(2026, 9, 3, 12);
  const a = await user(1, aJoined);
  await user(2, Date.UTC(2026, 10, 20, 9));
  const { accessToken } = await issueAppSession(a, "test");
  const state = await (await run(async () => terms.GET(await call(accessToken, {}, "/api/v1/terms")))).json();
  await run(async () => terms.POST(await call(accessToken, { method: "POST", body: JSON.stringify({ tick: true, hash: state.hash }) }, "/api/v1/terms")));

  const res = await run(async () => me.GET(await call(accessToken)));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.joinedAt, aJoined);
  // The Floor's plan line (board #309): the plan's display name with the desk's own count and limit.
  assert.equal(body.plan, "free");
  assert.equal(body.planName, "Free");
  assert.equal(body.used, 0);
  assert.ok(body.limit > 0);
});

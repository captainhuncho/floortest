import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The public JSON forms read at most PUBLIC_JSON_MAX; anything larger gets 413.
process.env.DATA_DIR = testDataDir("ft-body-caps-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

const big = JSON.stringify({ title: "x".repeat(1024 * 1024) });
const post = (url: string, body: string, chunked = false) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(chunked ? {} : { "content-length": String(Buffer.byteLength(body)) }) },
    body: chunked ? new Blob([body]).stream() : body,
    ...(chunked ? { duplex: "half" } : {}),
  } as RequestInit);

test("a 1 MB send or upload-finish body gets 413, with or without a Content-Length", async () => {
  const { q, now } = await import("../src/lib/db");
  await q.run(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES ('caps@example.test', 'h', 'Caps', 'capsuser', 'free', 'dj', 'UTC', ?, ?)",
    now(),
    now(),
  );
  const submit = await import("../src/app/api/submit/[handle]/route");
  const complete = await import("../src/app/api/submit/[handle]/complete/route");
  const ctx = { params: Promise.resolve({ handle: "capsuser" }) } as never;
  for (const chunked of [false, true]) {
    const a = (await inRequest(new Map(), "203.0.113.81", () => submit.POST(post("http://localhost/api/submit/capsuser", big, chunked), ctx))).answer as Response;
    assert.equal(a.status, 413, `send, chunked=${chunked}`);
    const b = (await inRequest(new Map(), "203.0.113.82", () => complete.POST(post("http://localhost/api/submit/capsuser/complete", big, chunked), ctx))).answer as Response;
    assert.equal(b.status, 413, `finish, chunked=${chunked}`);
  }
  const ok = (await inRequest(new Map(), "203.0.113.83", () => submit.POST(post("http://localhost/api/submit/capsuser", "{}"), ctx))).answer as Response;
  assert.notEqual(ok.status, 413, "a normal body is read");
});

test("tap-speed refuses a body far over 30 timings", async () => {
  const route = await import("../src/app/api/tap-speed/route");
  const a = (await inRequest(new Map(), "203.0.113.84", () => route.POST(post("http://localhost/api/tap-speed", JSON.stringify({ items: "x".repeat(20 * 1024) }))))).answer as Response;
  assert.equal(a.status, 413);
});

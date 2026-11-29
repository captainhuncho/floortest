import { test } from "node:test";
import assert from "node:assert/strict";

process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");

// Board #175: every /api/v1 route reads its JSON through body() in src/lib/api-v1.ts, which now stops reading past
// V1_MAX_BODY instead of holding a body of any size in memory.
const stream = (chunks: number, size: number) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < chunks; i++) c.enqueue(new Uint8Array(size).fill(32));
      c.close();
    },
  });
const post = (init: RequestInit) => new Request("http://localhost/api/v1/x", { method: "POST", ...init, duplex: "half" } as RequestInit);

test("a JSON object under the limit reads as before", async () => {
  const { body, V1_MAX_BODY } = await import("../src/lib/api-v1");
  assert.deepEqual(await body(post({ body: JSON.stringify({ refreshToken: "abc", n: 2 }) })), { refreshToken: "abc", n: 2 });
  const near = JSON.stringify({ note: "x".repeat(V1_MAX_BODY - 20) });
  assert.equal(((await body(post({ body: near }))).note as string).length, V1_MAX_BODY - 20, "just under the limit still reads");
});

test("a body over the limit reads as {}, streamed or with a Content-Length", async () => {
  const { body, V1_MAX_BODY } = await import("../src/lib/api-v1");
  assert.deepEqual(await body(post({ body: stream(40, 1024) })), {}, "streamed without a Content-Length");
  assert.deepEqual(await body(post({ body: "{}", headers: { "content-length": String(V1_MAX_BODY + 1) } })), {}, "declared size over the limit");
  assert.deepEqual(await body(post({ body: JSON.stringify({ note: "x".repeat(V1_MAX_BODY) }) })), {}, "valid JSON, but too big");
});

test("anything that isn't a JSON object reads as {}", async () => {
  const { body } = await import("../src/lib/api-v1");
  for (const raw of ["", "not json", "null", "[1,2]", "\"text\"", "42"]) assert.deepEqual(await body(post({ body: raw })), {}, JSON.stringify(raw));
  assert.deepEqual(await body(new Request("http://localhost/api/v1/x", { method: "POST" })), {}, "no body at all");
});

test("an oversized sign-in body gets the route's own answer, not a crash", async () => {
  const { POST } = await import("../src/app/api/v1/auth/refresh/route");
  const res = await POST(post({ body: stream(40, 1024) }));
  assert.ok(res.status >= 400 && res.status < 500, String(res.status));
});

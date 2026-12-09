import { test } from "node:test";
import assert from "node:assert/strict";

// Board #424: unknown /api/* paths answer 404 JSON, not the HTML not-found page, whatever the method.
test("an unknown /api path answers 404 JSON with no-store for every method", async () => {
  const route = await import("../src/app/api/[...path]/route");
  for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const) {
    const res = await route[method]();
    assert.equal(res.status, 404, method);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/, method);
    assert.equal(res.headers.get("cache-control"), "no-store", method);
    assert.deepEqual(await res.json(), { error: "Not found." }, method);
  }
});

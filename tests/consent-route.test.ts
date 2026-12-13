import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The cookie banner's choice set by the server (board #562): Safari keeps a cookie the page writes itself for 7 days
// at most, so the server sets the same one for its full year. Only our own pages may set it, only to the two choices.
process.env.DATA_DIR = testDataDir("ft-consent-route-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

let ip = 10;
const call = async (method: "POST" | "DELETE", body: unknown, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }, url = "https://floortest.app/api/consent") => {
  const route = await import("../src/app/api/consent/route");
  const req = new Request(url, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  return (await inRequest(new Map(), `198.51.100.${ip++}`, () => (method === "POST" ? route.POST(req) : route.DELETE(req)), { dropAfter: true })).answer as Response;
};

test("Accept and Not now are each set by the server for a year, first-party, Lax, Secure on https", async () => {
  for (const value of ["accepted", "rejected"]) {
    const r = await call("POST", { value });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get("set-cookie"), `ft_consent=${value}; Max-Age=31536000; Path=/; SameSite=Lax; Secure`);
    assert.equal(r.headers.get("cache-control"), "no-store");
  }
  const local = await call("POST", { value: "accepted" }, { "sec-fetch-site": "same-origin" }, "http://localhost:3000/api/consent");
  assert.equal(local.headers.get("set-cookie"), "ft_consent=accepted; Max-Age=31536000; Path=/; SameSite=Lax", "no Secure on plain http locally");
});

test("anything but the two choices is refused and sets nothing", async () => {
  for (const body of [{ value: "ACCEPTED" }, { value: "yes" }, { value: "" }, {}, { value: ["accepted"] }, "not json", { value: "accepted".repeat(20) }]) {
    const r = await call("POST", body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.headers.get("set-cookie"), null);
  }
});

test("another site, or a request with no browser origin, can't set or clear it", async () => {
  const others: Record<string, string>[] = [{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "https://evil.example" }, {}];
  for (const headers of others) {
    for (const method of ["POST", "DELETE"] as const) {
      const r = await call(method, method === "POST" ? { value: "accepted" } : undefined, headers);
      assert.equal(r.status, 403, `${method} ${JSON.stringify(headers)}`);
      assert.equal(r.headers.get("set-cookie"), null);
    }
  }
  assert.equal((await call("POST", { value: "accepted" }, { origin: "https://floortest.app" })).status, 204, "an older browser judged by Origin");
});

test("Cookie settings clears the choice from the server too, so the banner asks again on the next load", async () => {
  const r = await call("DELETE", undefined);
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("set-cookie"), "ft_consent=; Max-Age=0; Path=/; SameSite=Lax; Secure");
  const { consentFromCookieHeader } = await import("../src/lib/consent");
  assert.equal(consentFromCookieHeader("ft_consent="), null, "an empty cookie is no choice: nothing optional loads");
});

test("the route is rate limited like any other", async () => {
  const route = await import("../src/app/api/consent/route");
  const statuses: number[] = [];
  for (let i = 0; i < 31; i++) {
    const req = new Request("https://floortest.app/api/consent", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ value: "rejected" }) });
    statuses.push(((await inRequest(new Map(), "198.51.100.250", () => route.POST(req), { dropAfter: true })).answer as Response).status);
  }
  assert.equal(statuses.at(-1), 429);
});

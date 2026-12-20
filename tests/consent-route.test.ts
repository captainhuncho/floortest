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
let seq = Date.now() * 1000;
/** A fresh, rising sequence number, as the banner sends with each action. */
const next = () => ++seq;
const cookies = (r: Response) => r.headers.getSetCookie();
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
    const n = next();
    const r = await call("POST", { value, seq: n });
    assert.equal(r.status, 204);
    const expected = [`ft_consent=${value}.${n}; Max-Age=31536000; Path=/; SameSite=Lax; Secure`];
    // Not now raises the floor; Accept never touches it, so an Accept answered late can't lower it.
    if (value === "rejected") expected.push(`ft_consent_floor=${n}; Max-Age=31536000; Path=/; SameSite=Lax; Secure`);
    assert.deepEqual(cookies(r), expected);
    assert.equal(r.headers.get("cache-control"), "no-store");
  }
  const local = await call("POST", { value: "accepted", seq: next() }, { "sec-fetch-site": "same-origin" }, "http://localhost:3000/api/consent");
  assert.match(cookies(local)[0], /^ft_consent=accepted\.\d+; Max-Age=31536000; Path=\/; SameSite=Lax$/, "no Secure on plain http locally");
});

test("anything but the two choices is refused and sets nothing", async () => {
  const ok = next();
  const far = (Date.now() + 2 * 60 * 60_000) * 1000;
  for (const body of [{ value: "ACCEPTED", seq: ok }, { value: "yes", seq: ok }, { value: "", seq: ok }, { seq: ok }, { value: ["accepted"], seq: ok }, "not json", { value: "accepted".repeat(20), seq: ok }, { value: "accepted" }, { value: "accepted", seq: -1 }, { value: "accepted", seq: 1.5 }, { value: "accepted", seq: "12" }, { value: "accepted", seq: far }]) {
    const r = await call("POST", body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.headers.get("set-cookie"), null);
  }
});

test("another site, or a request with no browser origin, can't set or clear it", async () => {
  const others: Record<string, string>[] = [{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "https://evil.example" }, {}];
  for (const headers of others) {
    for (const method of ["POST", "DELETE"] as const) {
      const r = await call(method, method === "POST" ? { value: "accepted", seq: next() } : { seq: next() }, headers);
      assert.equal(r.status, 403, `${method} ${JSON.stringify(headers)}`);
      assert.equal(r.headers.get("set-cookie"), null);
    }
  }
  assert.equal((await call("POST", { value: "accepted", seq: next() }, { origin: "https://floortest.app" })).status, 204, "an older browser judged by Origin");
});

test("Cookie settings clears the choice from the server too, so the banner asks again on the next load", async () => {
  const n = next();
  const r = await call("DELETE", { seq: n });
  assert.equal(r.status, 204);
  assert.deepEqual(cookies(r), ["ft_consent=; Max-Age=0; Path=/; SameSite=Lax; Secure", `ft_consent_floor=${n}; Max-Age=31536000; Path=/; SameSite=Lax; Secure`]);
  assert.equal((await call("DELETE", undefined)).status, 400, "a withdrawal needs its number too");
  const { consentFromCookieHeader } = await import("../src/lib/consent");
  assert.equal(consentFromCookieHeader("ft_consent="), null, "an empty cookie is no choice: nothing optional loads");
});

test("the route is rate limited like any other", async () => {
  const route = await import("../src/app/api/consent/route");
  const statuses: number[] = [];
  for (let i = 0; i < 31; i++) {
    const req = new Request("https://floortest.app/api/consent", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ value: "rejected", seq: next() }) });
    statuses.push(((await inRequest(new Map(), "198.51.100.250", () => route.POST(req), { dropAfter: true })).answer as Response).status);
  }
  assert.equal(statuses.at(-1), 429);
});

test("a write older than the one the browser holds is ignored: the visitor's last action wins whatever order requests land in", async () => {
  const accept = next();
  const reject = next();
  const holding = { "sec-fetch-site": "same-origin", cookie: `ft_consent=rejected.${reject}; ft_consent_floor=${reject}` };
  const late = await call("POST", { value: "accepted", seq: accept }, holding);
  assert.equal(late.status, 204, "the same answer either way");
  assert.deepEqual(cookies(late), [], "an Accept older than the Not now already held sets nothing");
  const lateClear = await call("DELETE", { seq: accept }, holding);
  assert.deepEqual(cookies(lateClear), [], "an older Cookie settings sets nothing either");
  const same = await call("POST", { value: "rejected", seq: reject }, holding);
  assert.equal(cookies(same).length, 2, "the action the page already wrote itself is applied (its own copy carries the same number)");
  const n = next();
  const newer = await call("POST", { value: "accepted", seq: n }, holding);
  assert.deepEqual(cookies(newer).map((c) => c.split(";")[0]), [`ft_consent=accepted.${n}`], "a newer choice is applied, and leaves the floor alone");
});

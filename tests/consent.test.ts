import assert from "node:assert/strict";
import { test } from "node:test";
import { consentFromCookieHeader, isOpsHost, parseConsent } from "../src/lib/consent";

test("reads a saved choice", () => {
  assert.equal(parseConsent("accepted"), "accepted");
  assert.equal(parseConsent("rejected"), "rejected");
});

test("anything else is no choice yet, so nothing optional loads", () => {
  for (const value of [undefined, null, "", "true", "yes", "ACCEPTED"]) assert.equal(parseConsent(value), null);
});

test("finds the choice among other cookies", () => {
  assert.equal(consentFromCookieHeader("ft_theme=day; ft_consent=accepted; other=1"), "accepted");
  assert.equal(consentFromCookieHeader("ft_consent=rejected"), "rejected");
  assert.equal(consentFromCookieHeader("not_ft_consent=accepted"), null);
  assert.equal(consentFromCookieHeader(""), null);
});

test("only the ops host counts as ops (no cookie banner, nothing optional loads there)", () => {
  const app = "https://floortest.app";
  const ops = "https://ops.floortest.app";
  assert.equal(isOpsHost("ops.floortest.app", app, ops), true);
  assert.equal(isOpsHost("floortest.app", app, ops), false, "the live site keeps the banner");
  assert.equal(isOpsHost("www.floortest.app", app, ops), false);
  assert.equal(isOpsHost("localhost:3000", "http://localhost:3000", "http://localhost:3000"), false, "local and previews share one address");
  assert.equal(isOpsHost(null, app, ops), false);
  assert.equal(isOpsHost("ops.floortest.app", app, "not a url"), false);
});

test("choose then withdraw on the same page: the server hears the choice first, then the withdrawal, never the reverse", async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { window: g.window, document: g.document, fetch: g.fetch };
  const order: string[] = [];
  let releasePost!: () => void;
  g.window = { location: { protocol: "https:" }, dispatchEvent: () => true };
  g.document = { cookie: "" };
  g.fetch = (_url: string, init: { method: string; body?: string }) => {
    order.push(`start ${init.method}${init.body ? ` ${JSON.parse(init.body).value}` : ""}`);
    // The choice's request is slow; the withdrawal must still wait for it.
    if (init.method === "POST") return new Promise<Response>((r) => (releasePost = () => { order.push("end POST"); r(new Response(null, { status: 204 })); }));
    order.push("end DELETE");
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  try {
    const { writeConsent, clearConsent } = await import("../src/lib/consent");
    writeConsent("accepted");
    clearConsent();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(order, ["start POST accepted"], "the withdrawal waits while the choice is still on its way");
    releasePost();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(order, ["start POST accepted", "end POST", "start DELETE", "end DELETE"]);
  } finally {
    Object.assign(g, saved);
  }
});

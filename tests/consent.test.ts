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

test("a choice from an earlier page that lands after Cookie settings is cleared again; a new choice made here is kept", async (t) => {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { window: g.window, document: g.document, fetch: g.fetch };
  const jar = new Map<string, string>();
  const methods: string[] = [];
  const events: unknown[] = [];
  g.window = { location: { protocol: "https:" }, dispatchEvent: (e: CustomEvent) => events.push(e.detail) };
  g.document = {
    get cookie() {
      return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    set cookie(line: string) {
      const [pair, ...attrs] = line.split("; ");
      const [k, v] = pair.split("=");
      if (attrs.includes("Max-Age=0")) jar.delete(k);
      else jar.set(k, v);
    },
  };
  g.fetch = (_url: string, init: { method: string }) => {
    methods.push(init.method);
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { clearConsent, readConsent, writeConsent, WITHDRAW_RECHECKS_MS } = await import("../src/lib/consent");
    clearConsent();
    jar.set("ft_consent", "accepted"); // the earlier page's answer arrives late
    // Before the re-check: nothing on this page may treat it as a choice (Sentry, visits and the source field read this).
    assert.equal(readConsent(), null, "a late choice counts for nothing on this page");
    assert.ok(!events.includes("accepted"), "and no change is announced, so nothing optional starts");
    t.mock.timers.tick(WITHDRAW_RECHECKS_MS[0]);
    await new Promise((r) => setImmediate(r));
    assert.equal(jar.get("ft_consent"), undefined, "the late choice is cleared again");
    assert.equal(methods.filter((m) => m === "DELETE").length, 2, "and the server is told again");

    clearConsent();
    writeConsent("rejected"); // a fresh choice on this page after withdrawing
    t.mock.timers.tick(WITHDRAW_RECHECKS_MS.at(-1)!);
    await new Promise((r) => setImmediate(r));
    assert.equal(jar.get("ft_consent"), "rejected", "a choice made after the withdrawal stays");
    assert.equal(readConsent(), "rejected", "and counts again");
    assert.deepEqual(events.filter((e) => e === "accepted"), [], "no Accept was ever announced");
  } finally {
    t.mock.timers.reset();
    Object.assign(g, saved);
  }
});

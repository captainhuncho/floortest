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

/** A browser tab: a cookie jar, sessionStorage that survives reloads, and every request the banner starts. */
function tab() {
  const jar = new Map<string, string>();
  const storage = new Map<string, string>();
  const sent: { method: string; body: { value?: string; seq: number }; keepalive: boolean; signal: boolean }[] = [];
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { window: g.window, document: g.document, fetch: g.fetch, sessionStorage: g.sessionStorage };
  const setCookie = (line: string) => {
    const [pair, ...attrs] = line.split(";");
    const [name, ...value] = pair.split("=");
    if (attrs.some((a) => a.trim() === "Max-Age=0")) jar.delete(name.trim());
    else jar.set(name.trim(), value.join("="));
  };
  g.window = { location: { protocol: "https:" }, dispatchEvent: () => true };
  g.document = {
    get cookie() {
      return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    set cookie(line: string) {
      setCookie(line);
    },
  };
  g.sessionStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) };
  g.fetch = (_url: string, init: RequestInit) => {
    sent.push({ method: init.method!, body: JSON.parse(String(init.body)), keepalive: init.keepalive === true, signal: init.signal instanceof AbortSignal });
    return new Promise<Response>(() => {}); // Answers land only when a test says so (land()).
  };
  return {
    jar,
    sent,
    /** A server answer landing in the browser, however late. */
    land: (...lines: string[]) => lines.forEach(setCookie),
    restore: () => Object.assign(g, saved),
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test("Accept, Cookie settings, then Not now before the first answer: all three leave at once, and a late Accept starts nothing", async () => {
  const t = tab();
  try {
    const { writeConsent, clearConsent, readConsent } = await import("../src/lib/consent");
    writeConsent("accepted");
    clearConsent();
    writeConsent("rejected"); // "Not now" reloads the page straight after: nothing may wait in a queue behind the Accept.
    assert.deepEqual(t.sent.map((r) => `${r.method} ${r.body.value ?? ""}`.trim()), ["POST accepted", "DELETE", "POST rejected"]);
    assert.ok(t.sent.every((r) => r.keepalive && r.signal), "each carries keepalive (outlives the reload) and a timeout");
    const [accept, , reject] = t.sent.map((r) => r.body.seq);
    assert.ok(accept < reject, "later actions carry higher numbers");
    // The reload, then the Accept's answer lands last.
    t.land(`ft_consent=accepted.${accept}; Max-Age=31536000; Path=/`);
    assert.equal(readConsent(), "rejected", "the visitor's last action wins: nothing optional starts");
    await settle();
    assert.equal(t.jar.get("ft_consent"), `rejected.${reject}`, "and it is written back over the late answer");
    assert.equal(t.jar.get("ft_consent_floor"), String(reject));
    assert.deepEqual(t.sent.at(-1)?.body, { value: "rejected", seq: reject }, "and sent to the server again");
  } finally {
    t.restore();
  }
});

test("a choice from an earlier page that lands after Cookie settings counts for nothing; a newer one from another tab counts", async () => {
  const t = tab();
  try {
    const { writeConsent, clearConsent, readConsent } = await import("../src/lib/consent");
    writeConsent("accepted");
    const early = t.sent.at(-1)!.body.seq;
    clearConsent(); // The next page: Cookie settings.
    t.land(`ft_consent=accepted.${early}; Path=/`);
    assert.equal(readConsent(), null, "the banner asks again; nothing optional starts");
    await settle();
    assert.equal(t.jar.has("ft_consent"), false, "the late choice is cleared again");
    // Another tab chooses after this one's withdrawal: its cookie carries a higher number, and counts here too.
    t.land(`ft_consent=accepted.${t.sent.at(-1)!.body.seq + 1000}; Path=/`);
    assert.equal(readConsent(), "accepted");
  } finally {
    t.restore();
  }
});

test("a choice saved before sequence numbers existed still counts when this tab hasn't acted since", async () => {
  const t = tab();
  try {
    const { readConsent } = await import("../src/lib/consent");
    t.land("ft_consent=rejected; Path=/");
    // This test's tab is fresh, but the module remembers nothing across tabs except what storage holds.
    assert.equal(readConsent(), "rejected");
  } finally {
    t.restore();
  }
});

test("Cookie settings answered first, the Accept answered late, then the tab closes: a new tab finds no choice and starts nothing", async () => {
  // Safety, 14 Dec: the late Accept's answer was built from the cookies sent with it, before the withdrawal.
  const t = tab();
  try {
    const { writeConsent, clearConsent, consentFromCookieHeader } = await import("../src/lib/consent");
    writeConsent("accepted");
    const accept = t.sent.at(-1)!.body.seq;
    clearConsent();
    const withdraw = t.sent.at(-1)!.body.seq;
    t.land("ft_consent=; Max-Age=0; Path=/", `ft_consent_floor=${withdraw}; Max-Age=31536000; Path=/`);
    t.land(`ft_consent=accepted.${accept}; Max-Age=31536000; Path=/`);
    // The tab closes: its sessionStorage is gone. A new tab reads only the cookies.
    assert.equal(consentFromCookieHeader(document.cookie), null, "the late Accept is older than the floor: no choice, the banner asks");
    // The same after "Not now" (rejected raises the floor too).
    t.land(`ft_consent_floor=${withdraw + 5}; Path=/`, `ft_consent=accepted.${withdraw + 1}; Path=/`);
    assert.equal(consentFromCookieHeader(document.cookie), null);
    // A newer Accept, from any tab, counts.
    t.land(`ft_consent=accepted.${withdraw + 9}; Path=/`);
    assert.equal(consentFromCookieHeader(document.cookie), "accepted");
  } finally {
    t.restore();
  }
});

test("a saved choice reads with or without its number; a number below the floor reads as none", async () => {
  const { consentFromCookieHeader } = await import("../src/lib/consent");
  assert.equal(consentFromCookieHeader("ft_consent=accepted"), "accepted", "saved before numbers existed");
  assert.equal(consentFromCookieHeader("ft_consent=rejected.5; ft_consent_floor=5"), "rejected");
  assert.equal(consentFromCookieHeader("ft_consent=accepted.4; ft_consent_floor=5"), null);
  assert.equal(consentFromCookieHeader("ft_consent=accepted; ft_consent_floor=5"), null, "an old Accept below any floor is none");
  assert.equal(consentFromCookieHeader("ft_consent=accepted.x"), "accepted", "an unreadable number counts as 0");
});

test("a new choice always numbers above the floor and the choice it finds, even when they came from a clock running ahead", async () => {
  const t = tab();
  try {
    const { writeConsent, readConsent } = await import("../src/lib/consent");
    const ahead = (Date.now() + 30 * 60_000) * 1000;
    t.land(`ft_consent_floor=${ahead}; Path=/`, `ft_consent=rejected.${ahead}; Path=/`);
    writeConsent("accepted");
    assert.ok(t.sent.at(-1)!.body.seq > ahead);
    assert.equal(readConsent(), "accepted", "the real Accept counts at once, not after the clock catches up");
  } finally {
    t.restore();
  }
});

test("a choice saved before numbers existed: Not now stays Not now, and nothing reads as accepted by default", async () => {
  const { consentFromCookieHeader } = await import("../src/lib/consent");
  assert.equal(consentFromCookieHeader("ft_consent=rejected"), "rejected");
  assert.equal(consentFromCookieHeader(""), null, "no choice: nothing optional loads");
});

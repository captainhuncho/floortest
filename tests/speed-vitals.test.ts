import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// A throwaway local database for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-speed-vitals-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

// Owner 25 Nov: Google's Web Vitals (web-vitals library) measured in-house, no third party.
test("each web-vitals measure becomes one row of the right kind; CLS is stored x1000", async () => {
  const { vitalRow } = await import("../src/lib/vitals");
  const nav = "navigate" as const;
  assert.deepEqual(vitalRow({ name: "FCP", value: 812.4, navigationType: nav }, "/pricing"), { kind: "load", path: "/pricing", target: "page", ms: 812 });
  assert.equal(vitalRow({ name: "LCP", value: 2100, navigationType: nav }, "/")?.kind, "lcp");
  assert.equal(vitalRow({ name: "INP", value: 96, navigationType: nav }, "/")?.kind, "inp");
  assert.equal(vitalRow({ name: "TTFB", value: 310, navigationType: nav }, "/")?.kind, "ttfb");
  assert.deepEqual(vitalRow({ name: "CLS", value: 0.137, navigationType: nav }, "/"), { kind: "cls", path: "/", target: "page", ms: 137 });
});

test("pages restored from the back/forward cache and impossible values are left out", async () => {
  const { vitalRow } = await import("../src/lib/vitals");
  assert.equal(vitalRow({ name: "LCP", value: 40, navigationType: "back-forward-cache" }, "/"), null);
  assert.equal(vitalRow({ name: "FCP", value: 40, navigationType: "back-forward" }, "/"), null);
  assert.equal(vitalRow({ name: "LCP", value: -1, navigationType: "navigate" }, "/"), null);
  assert.equal(vitalRow({ name: "LCP", value: 90_000, navigationType: "navigate" }, "/"), null);
});

test("the speed endpoint keeps the new kinds, drops values over each kind's ceiling, and files unknown kinds as taps", async () => {
  const { q } = await import("../src/lib/db");
  const { POST } = await import("../src/app/api/tap-speed/route");
  const items = [
    { kind: "lcp", path: "/pricing", target: "page", ms: 2400 },
    { kind: "cls", path: "/pricing", target: "page", ms: 120 },
    { kind: "inp", path: "/pricing", target: "page", ms: 180 },
    { kind: "ttfb", path: "/pricing", target: "page", ms: 420 },
    { kind: "inp", path: "/pricing", target: "page", ms: 20_000 }, // over INP's 10 s ceiling: dropped
    { kind: "cls", path: "/pricing", target: "page", ms: 50_000 }, // a shift of 50: impossible, dropped
    { kind: "toString", path: "/pricing", target: "page", ms: 70 }, // not a kind: counted as a tap
  ];
  await POST(new Request("http://localhost/api/tap-speed", { method: "POST", headers: { "x-real-ip": "6.6.6.6" }, body: JSON.stringify({ device: "phone", browser: "Safari", items }) }));
  const rows = await q.all<{ kind: string; ms: number }>("SELECT kind, ms FROM tap_timings ORDER BY id");
  assert.deepEqual(
    rows.map((r) => [r.kind, Number(r.ms)]),
    [
      ["lcp", 2400],
      ["cls", 120],
      ["inp", 180],
      ["ttfb", 420],
      ["tap", 70],
    ],
  );
});

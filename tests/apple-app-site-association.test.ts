import { strict as assert } from "node:assert";
import fs from "node:fs";
import { test } from "node:test";

process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");

// Passkeys in the iPhone app (owner, 21 Nov): iOS checks this file before it offers floortest.app passkeys in the app.
test("the app-site association file is plain JSON naming only the app, for passkeys only", async () => {
  const { GET } = await import("../src/app/.well-known/apple-app-site-association/route");
  const res = GET();
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
  assert.deepEqual(await res.json(), { webcredentials: { apps: ["2TD2SFUJGR.app.floortest"] } });
});

test("the app's entitlement claims passkeys on floortest.app only (no app links, no www, no developer mode)", () => {
  const plist = fs.readFileSync(new URL("../mobile/ios/App/App/App.entitlements", import.meta.url), "utf8");
  const domains = [...plist.matchAll(/<string>([^<]*:[^<]*)<\/string>/g)].map((m) => m[1]);
  assert.deepEqual(domains, ["webcredentials:floortest.app"]);
});

test("the proxy serves the association file behind the coming-soon gate, with no redirect", async () => {
  Object.assign(process.env, { NODE_ENV: "production", SITE_PASSWORD: "letmein", OPS_URL: "" });
  const { NextRequest } = await import("next/server");
  const { proxy } = await import("../src/proxy");
  const res = await proxy(new NextRequest("https://floortest.app/.well-known/apple-app-site-association"));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("location"), null);
  assert.doesNotMatch(res.headers.get("x-middleware-rewrite") ?? "", /coming-soon|_not-found/);
});

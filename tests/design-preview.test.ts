import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

const host = "floortest-git-mobile-next-maxwelladjavon-5776s-projects.vercel.app";
const request = (name = host, path = "/", accept = "text/html") =>
  new NextRequest("https://" + name + path, { headers: { host: name, accept } });

test("only the protected preview homepage gets the isolated prototype", async () => {
  Object.assign(process.env, { APP_SECRET: "test-".padEnd(48, "x"), SITE_PASSWORD: "", OPS_URL: "", VERCEL_ENV: "preview" });
  const { proxy } = await import("../src/proxy");
  const res = await proxy(request());
  const body = await res.text();
  assert.ok(body.includes("FloorTest website prototype"));
  assert.ok(body.includes("?h0:'floor'"));
  assert.ok(body.includes("floortest.app/"));
  const nonce = body.match(/<script nonce="([^"]+)">/)?.[1];
  assert.ok(nonce);
  const csp = res.headers.get("content-security-policy")!;
  assert.ok(csp.includes("script-src 'nonce-" + nonce + "'"));
  assert.match(csp, /sandbox allow-scripts;/);
  assert.match(csp, /connect-src 'none'/);
  assert.match(res.headers.get("cache-control")!, /no-store/);
  for (const req of [request("floortest.app"), request(host, "/dashboard/send"), request(host, "/?deleted=1"), request(host, "/", "text/x-component")]) {
    assert.equal((await proxy(req)).headers.get("x-middleware-next"), "1");
  }
  process.env.VERCEL_ENV = "production";
  assert.equal((await proxy(request())).headers.get("x-middleware-next"), "1");
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { isAppUserAgent } from "../src/lib/app-ua";

test("the app's web view is told apart from a browser by its user-agent marker", () => {
  assert.equal(isAppUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 FloorTestApp"), true);
  assert.equal(isAppUserAgent("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 FloorTestApp"), true);
  assert.equal(isAppUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"), false);
  assert.equal(isAppUserAgent("NotFloorTestAppX"), false);
  assert.equal(isAppUserAgent(""), false);
});

// App Review 4.8 (owner, 15 and 21 Nov): Google sign-in stays on the website until the app offers Sign in with Apple.
test("every page that can offer Google sign-in checks it's not inside the app", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const pages: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "page.tsx" && fs.readFileSync(p, "utf8").includes("googleConfig()")) pages.push(p);
    }
  };
  walk(path.join(import.meta.dirname, "../src/app"));
  assert.ok(pages.length >= 3, `found ${pages.length}`);
  for (const p of pages) assert.match(fs.readFileSync(p, "utf8"), /inApp\(\)/, p);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The app's human-check page (board #65): the solved token goes only to the app's message handler, as a plain string,
// and never into an address, storage, the console or a request from the page.
const client = readFileSync("src/app/app/human-check/HumanCheck.tsx", "utf8");
const page = readFileSync("src/app/app/human-check/page.tsx", "utf8");

test("the token goes to the app's handler as a plain string, once", () => {
  assert.match(client, /messageHandlers\?\.floortestHumanCheck/);
  assert.match(client, /app\.postMessage\(token\)/);
  assert.equal((client.match(/postMessage\(/g) ?? []).length, 1, "one place posts");
  assert.match(client, /token\.length > TOKEN_MAX/);
  assert.match(client, /TOKEN_MAX = 2048/);
});

test("the token never reaches an address, storage, the console or a request", () => {
  for (const banned of [/location\.(href|assign|replace|hash|search)\s*=/, /location\.(assign|replace)\(/, /history\.(push|replace)State/, /localStorage|sessionStorage|document\.cookie/, /console\.\w+\(/, /fetch\(|XMLHttpRequest|sendBeacon/, /URLSearchParams|searchParams|router\.(push|replace)/]) {
    assert.doesNotMatch(client, banned, String(banned));
  }
  assert.doesNotMatch(page, /searchParams|params/, "the page reads no query parameters");
});

test("only the bot check runs, with the sign-in action", () => {
  assert.match(client, /<Turnstile siteKey=\{siteKey\} action="auth"/);
  assert.match(page, /robots: \{ index: false, follow: false \}/);
});

test("a failed check says so and offers Try again", () => {
  assert.match(client, /onError=\{\(\) => setState/);
  assert.match(client, /state === "failed" \? "The check couldn\u2019t finish/);
  assert.match(client, /Try again/);
  const widget = readFileSync("src/components/Turnstile.tsx", "utf8");
  assert.match(widget, /"error-callback": \(\) => \{\s*errorRef\.current\?\.\(\);\s*return true;/, "still handled, and the page is told");
});

test("the cookie banner and pull to refresh stay off app sheets only", async () => {
  const { appSheet } = await import("../src/lib/app-sheet");
  assert.equal(appSheet("/app/human-check"), true);
  for (const p of ["/", "/app", "/apple", "/dashboard/floor", null]) assert.equal(appSheet(p), false, String(p));
  assert.match(readFileSync("src/components/ConsentBanner.tsx", "utf8"), /consent !== null \|\| sheet/);
  assert.match(readFileSync("src/components/PullToRefresh.tsx", "utf8"), /appSheet\(usePathname\(\)\) \? null/);
});

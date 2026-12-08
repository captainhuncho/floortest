import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CLIENT_PACKAGES, FONTS, NOTICES_FILE, render } from "../scripts/third-party-notices";
import pkg from "../package.json" with { type: "json" };

const notices = () => fs.readFileSync(NOTICES_FILE, "utf8");

test("the notices file is served and matches what the script writes from node_modules", () => {
  assert.equal(notices(), render(), "public/third-party-licenses.txt is out of date: run npx tsx scripts/third-party-notices.ts");
  assert.ok(notices().startsWith("Third-party software notices.\n"));
});

test("the notices name both self-hosted fonts with their copyright lines and the OFL text", () => {
  for (const font of FONTS) {
    const copyright = fs.readFileSync(font.ofl, "utf8").split("\n").find((l) => l.startsWith("Copyright"))!;
    assert.ok(notices().includes(`${font.name}\n${copyright.trim()}`), font.name);
  }
  assert.ok(notices().includes("SIL OPEN FONT LICENSE Version 1.1"));
});

test("every runtime dependency that ships to the browser has a notice", () => {
  // The direct dependencies found in the browser source maps (8 Dec 2026); the rest are server-only.
  const shippedDeps = ["next", "@sentry/nextjs", "@simplewebauthn/browser", "@vercel/analytics", "music-metadata", "simple-icons", "web-vitals"];
  const deps = Object.keys(pkg.dependencies);
  for (const name of shippedDeps) {
    assert.ok(deps.includes(name), `${name} is still a runtime dependency`);
    assert.ok(CLIENT_PACKAGES.some((p) => p.name === name), `${name} is on the client list`);
  }
  for (const { name } of [...CLIENT_PACKAGES, { name: "core-js" }]) assert.ok(notices().includes(`\n${name}\n\n`), name);
});

test("the notices carry no version numbers and no page links to them", () => {
  assert.doesNotMatch(notices(), /\b\d+\.\d+\.\d+\b/);
  assert.equal(fs.existsSync("src/app/licenses"), false);
});

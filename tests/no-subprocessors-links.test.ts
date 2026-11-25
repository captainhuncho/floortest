import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// The Sub-processors page was removed (owner, 25 Nov): no page, footer, list or link may still point at it.
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

test("no page or list links to the removed Sub-processors page", () => {
  const hits = [...files("src"), ...files("public")].filter((f) => /\/subprocessors\b/.test(readFileSync(f, "utf8")));
  assert.deepEqual(hits, []);
});

// The legal pages name providers by type only (owner, 25 Nov: categories on the cookie pages too). Licenses is left out
// on purpose: open-source credits must name each package's author. Code, headers and the CSP outside these pages may
// still name the services, so only each page's own text (page.tsx) is checked, not its form code.
const LEGAL_PAGES = ["terms", "privacy", "cookies", "privacy-choices", "content-rules", "takedown", "law-enforcement", "security", "contact", "trust"];

test("no legal page names a provider", () => {
  const hits = LEGAL_PAGES.map((page) => join("src/app", page, "page.tsx")).filter((f) =>
    /\b(Vercel|Neon|Cloudflare|Resend|Sentry|Turnstile)\b/.test(readFileSync(f, "utf8")),
  );
  assert.deepEqual(hits, []);
});

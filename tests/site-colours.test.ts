import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/* One colour set for the whole website (owner, 20 Dec; docs/04-design.md). These tests read the stylesheet itself. */
const css = fs.readFileSync("src/app/globals.css", "utf8");

type Colours = Record<string, string>;
/** The colour names and values in the first block that starts with `open`. */
function block(open: string): Colours {
  const start = css.indexOf(open);
  assert.ok(start >= 0, `${open} is in globals.css`);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/--((?:color|desk)-[\w-]+):\s*(#[0-9a-f]{6})\b/g)].map((m) => [m[1], m[2]]));
}

const night = { ...block("@theme {"), ...block("\n:root {\n  --desk-pri") };
const day = block("\n.theme-day {");

const SURFACES = ["color-ink", "color-ink-2", "color-ink-3", "color-ink-4", "color-card", "color-well"];
const TEXT = ["color-bone", "color-mute", "color-faint", "color-lime", "color-danger", "desk-amber"];
/** A fill and the words or icon on it. */
const FILLS = [
  ["desk-pri", "desk-on-pri"],
  ["desk-fill", "desk-on-fill"],
  ["desk-banner", "desk-on-banner"],
  ["desk-sec", "color-bone"],
  ["desk-sec", "color-danger"],
  ["color-danger", "color-on-danger"],
  ["color-bone", "color-ink"],
  ["color-lime", "color-ink"],
];

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

for (const [name, set] of [["Night", night], ["Day", day]] as const) {
  test(`${name}: words, field edges and filled pieces are readable (WCAG 1.4.3, 1.4.11)`, () => {
    const check = (over: string, under: string, least: number) => {
      assert.ok(set[over] && set[under], `${over} and ${under} have a value`);
      const ratio = contrast(set[over], set[under]);
      assert.ok(ratio >= least, `${name}: ${over} on ${under} is ${ratio.toFixed(2)}, needs ${least}`);
    };
    for (const under of SURFACES) {
      for (const over of TEXT) check(over, under, 4.5);
      check("color-field", under, 3);
    }
    for (const [fill, words] of FILLS) check(words, fill, 4.5);
  });
}

test("every copy of the set has the same values", () => {
  assert.deepEqual(block("\n.theme-system {"), day, "System by day is Day");
  assert.deepEqual(block("body:has(#theme-root.theme-day) > .desk-look {"), day, "the cookie banner by day is Day");
  assert.deepEqual(block("body:has(#theme-root.theme-system) > .desk-look {"), day, "the cookie banner on System is Day");
  assert.deepEqual(block(".theme-root .keep-night {"), night, "a piece kept dark is Night");
});

/** Files under src that match. */
function walk(dir: string, match: RegExp): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p, match) : match.test(e.name) ? [p] : [];
  });
}

/* The colours before 20 Dec, as hex and as rgb. */
const OLD = /#(?:10110f|171815|1e1f1b|2a2e24|2c2e29|3a3d37|6b6e64|f1f1eb|a3a69b|94978e|fafaf6|f1f3e8|e6e9da|f4f5ee|e3e6d8|cfd3c0|8d9184|0d0e0b|4c4f45|66695e|b9bdaa|c4321f|c2331f|9a5a0c|e2ff7a|536400|3d5200|5f8000)\b|rgba?\((?:16[ ,]+17[ ,]+15|241[ ,]+241[ ,]+235|163[ ,]+166[ ,]+155|13[ ,]+14[ ,]+11|250[ ,]+250[ ,]+246)\b/gi;
/* Not part of the switch (owner, 20 Dec): emails, the callout card picture, the QR codes (they must scan), the tab icons, and
   the photo and glass on the sign-in and Coming soon pages. */
const KEPT = [
  "src/lib/email-html.ts",
  "src/lib/callout-card/render.ts",
  "src/app/dashboard/actions/security.ts",
  "src/app/api/qr/[handle]/route.ts",
  "src/app/icon.svg",
  "src/app/admin/icon.svg",
  "src/app/ops-login/icon.svg",
  "src/app/(auth)/auth.css",
  "src/app/coming-soon/gate.css",
];

test("no colour from before the switch is left on the website", () => {
  const left = walk("src", /\.(tsx?|css|svg)$/)
    .filter((f) => !KEPT.includes(f))
    .flatMap((f) => [...fs.readFileSync(f, "utf8").matchAll(OLD)].map((m) => `${f}: ${m[0]}`));
  assert.deepEqual(left, []);
});

test("a fill with words on it changes together with its words, so no number disappears by day", () => {
  const wrong = walk("src", /\.tsx?$/).flatMap((f) =>
    [...fs.readFileSync(f, "utf8").matchAll(/["'`][^"'`\n]*["'`]/g)]
      .map((m) => m[0])
      .filter((s) => {
        const has = (c: string) => new RegExp(`(?<![\\w/-])${c.replace(/[()]/g, "\\$&")}(?![\\w/-])`).test(s);
        return (
          (has("bg-lime") && (has("text-ink") || has("text-bone"))) ||
          has("bg-(--desk-fill)") !== has("text-(--desk-on-fill)") ||
          has("bg-(--desk-pri)") !== has("text-(--desk-on-pri)") ||
          has("bg-(--desk-banner)") !== has("text-(--desk-on-banner)")
        );
      })
      .map((s) => `${f}: ${s}`),
  );
  assert.deepEqual(wrong, []);
});

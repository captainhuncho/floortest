/**
 * Writes public/third-party-licenses.txt: the licence text and copyright line of every package whose code reaches the
 * browser, grouped by licence, plus the SIL Open Font License once with the copyright lines of the two self-hosted
 * fonts. The file is served but nothing on the site links to it.
 *
 * Run after adding, removing or upgrading a package that ships to the browser:
 *   npx tsx scripts/third-party-notices.ts
 * tests/third-party-notices.test.ts fails when the file is out of date.
 *
 * CLIENT_PACKAGES is kept by hand: server-only packages (database, storage, image and card rendering, QR codes, the
 * server half of error tracking) never reach the browser and are left out. No version numbers go in the file.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
export const NOTICES_FILE = path.join(ROOT, "public", "third-party-licenses.txt");

/** Every package whose code or output (scripts, styles, icon paths) is sent to the browser. */
export const CLIENT_PACKAGES = [
  "next", "react", "react-dom", "scheduler", "@swc/helpers", "styled-jsx",
  "@sentry/nextjs", "@sentry/react", "@sentry/browser", "@sentry/browser-utils", "@sentry/core", "@sentry/conventions",
  "@sentry/feedback", "@sentry/replay", "@sentry/replay-canvas",
  "@vercel/analytics", "web-vitals", "@simplewebauthn/browser", "clsx", "tailwind-merge", "simple-icons", "tailwindcss",
] as const;

/** The self-hosted fonts (src/app/fonts.ts) and the upstream OFL file kept beside each one. */
export const FONTS = [
  { name: "Instrument Serif", ofl: "src/app/fonts/OFL-instrument-serif.txt" },
  { name: "JetBrains Mono", ofl: "src/app/fonts/OFL-jetbrains-mono.txt" },
] as const;

const LICENSE_FILE = /^(licen[cs]e|copying)(\.(md|txt))?$/i;
const RULE = "=".repeat(78);

function licenceOf(name: string) {
  const dir = path.join(ROOT, "node_modules", name);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as { license?: string };
  const file = fs.readdirSync(dir).find((f) => LICENSE_FILE.test(f));
  if (!pkg.license || !file) throw new Error(`${name}: no licence field or licence file in node_modules`);
  return { name, license: pkg.license, text: fs.readFileSync(path.join(dir, file), "utf8").trim() };
}

function fontNotice() {
  const texts = FONTS.map((f) => fs.readFileSync(path.join(ROOT, f.ofl), "utf8").replace(/\r\n/g, "\n"));
  const copyrights = texts.map((t) => t.split("\n").find((l) => l.startsWith("Copyright"))?.trim());
  if (copyrights.some((c) => !c)) throw new Error("A font's OFL file has no Copyright line");
  // The licence body starts at the preamble; the copyright lines above it differ per font.
  const body = texts[0].slice(texts[0].indexOf("SIL OPEN FONT LICENSE")).trim();
  return [
    `${RULE}\nSIL-OFL-1.1\n${RULE}`,
    ...FONTS.map((f, i) => `${f.name}\n${copyrights[i]}`),
    "This Font Software is licensed under the SIL Open Font License, Version 1.1.",
    body,
  ].join("\n\n");
}

export function render() {
  const groups = new Map<string, ReturnType<typeof licenceOf>[]>();
  for (const entry of CLIENT_PACKAGES.map(licenceOf)) groups.set(entry.license, [...(groups.get(entry.license) ?? []), entry]);
  const sections = [...groups.keys()].sort().map((license) =>
    [`${RULE}\n${license}\n${RULE}`, ...groups.get(license)!.sort((a, b) => a.name.localeCompare(b.name)).map((e) => `${e.name}\n\n${e.text}`)].join("\n\n" + "-".repeat(78) + "\n\n"),
  );
  return ["Third-party software notices.", ...sections, fontNotice()].join("\n\n\n") + "\n";
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  fs.writeFileSync(NOTICES_FILE, render());
  process.stdout.write(`Wrote ${path.relative(ROOT, NOTICES_FILE)}\n`);
}

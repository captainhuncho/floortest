/**
 * Writes public/third-party-licenses.txt: the licence text and copyright line of every package whose code reaches the
 * browser, grouped by licence, plus the SIL Open Font License once with the copyright lines of the two self-hosted
 * fonts. The file is served but nothing on the site links to it.
 *
 * Run after adding, removing or upgrading a package that ships to the browser:
 *   npx tsx scripts/third-party-notices.ts
 * tests/third-party-notices.test.ts fails when the file is out of date.
 *
 * CLIENT_PACKAGES is the list of packages found in a production build's browser source maps (8 Dec 2026: build with
 * productionBrowserSourceMaps on, kept local, every `node_modules/<pkg>` in each chunk map's sources). Server-only
 * packages (database, storage, image and card rendering, QR codes, the server half of error tracking) never reach the
 * browser and are left out. To re-check, repeat that build after a client-side dependency changes. No version numbers
 * go in the file.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const NODE_MODULES = path.join(ROOT, "node_modules");
export const NOTICES_FILE = path.join(ROOT, "public", "third-party-licenses.txt");

type ClientPackage = { name: string; dir?: string; license?: string };

/** Copies the framework bundles inside its own folder; their package.json carries no licence field. */
const vendored = (name: string, license?: string): ClientPackage => ({ name, dir: `next/dist/compiled/${name}`, license });

/** Every package whose code or output (scripts, styles, icon paths) is sent to the browser. */
export const CLIENT_PACKAGES: readonly ClientPackage[] = [
  { name: "next" }, { name: "@swc/helpers" },
  vendored("react", "MIT"), vendored("react-dom", "MIT"), vendored("scheduler", "MIT"), vendored("react-server-dom-turbopack", "MIT"),
  vendored("path-to-regexp"), vendored("process"),
  { name: "@sentry/nextjs" }, { name: "@sentry/react" }, { name: "@sentry/browser" }, { name: "@sentry/browser-utils" },
  { name: "@sentry/core" }, { name: "@sentry/conventions" },
  { name: "@vercel/analytics" }, { name: "web-vitals" }, { name: "@simplewebauthn/browser" }, { name: "simple-icons" },
  { name: "music-metadata" }, { name: "@borewit/text-codec" }, { name: "@tokenizer/inflate" }, { name: "content-type" },
  { name: "debug" }, { name: "ms" }, { name: "file-type" }, { name: "ieee754" }, { name: "media-typer" }, { name: "strtok3" },
  { name: "token-types" }, { name: "uint8array-extras" }, { name: "win-guid" },
  { name: "tailwindcss" },
];

/**
 * The framework's prebuilt polyfill file (served only to browsers without module scripts) bundles core-js without a
 * licence file. Its copyright line is read from that file; core-js is MIT.
 */
const POLYFILL = "next/dist/build/polyfills/polyfill-nomodule.js";

/** The self-hosted fonts (src/app/fonts.ts) and the upstream OFL file kept beside each one. */
export const FONTS = [
  { name: "Instrument Serif", ofl: "src/app/fonts/OFL-instrument-serif.txt" },
  { name: "JetBrains Mono", ofl: "src/app/fonts/OFL-jetbrains-mono.txt" },
] as const;

const LICENSE_FILE = /^(licen[cs]e|copying)(\.(md|txt))?$/i;
const RULE = "=".repeat(78);
const MIT_BODY = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.`;

type Notice = { name: string; license: string; text: string };

function licenceOf({ name, dir = name, license }: ClientPackage): Notice {
  const folder = path.join(NODE_MODULES, dir);
  const pkg = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8")) as { license?: string };
  const file = fs.readdirSync(folder).find((f) => LICENSE_FILE.test(f));
  const id = license ?? pkg.license;
  if (!id || !file) throw new Error(`${name}: no licence field or licence file in node_modules/${dir}`);
  return { name, license: id, text: fs.readFileSync(path.join(folder, file), "utf8").trim() };
}

function polyfillNotice(): Notice {
  const source = fs.readFileSync(path.join(NODE_MODULES, POLYFILL), "utf8");
  const copyright = source.match(/copyright:"([^"]+)"/)?.[1];
  if (!copyright) throw new Error(`${POLYFILL}: no core-js copyright line`);
  return { name: "core-js", license: "MIT", text: `Copyright ${copyright.replace(/^©\s*/, "(c) ")}\n\n${MIT_BODY}` };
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
  const groups = new Map<string, Notice[]>();
  for (const entry of [...CLIENT_PACKAGES.map(licenceOf), polyfillNotice()]) groups.set(entry.license, [...(groups.get(entry.license) ?? []), entry]);
  const sections = [...groups.keys()].sort().map((license) =>
    [`${RULE}\n${license}\n${RULE}`, ...groups.get(license)!.sort((a, b) => a.name.localeCompare(b.name)).map((e) => `${e.name}\n\n${e.text}`)].join("\n\n" + "-".repeat(78) + "\n\n"),
  );
  return ["Third-party software notices.", ...sections, fontNotice()].join("\n\n\n") + "\n";
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  fs.writeFileSync(NOTICES_FILE, render());
  process.stdout.write(`Wrote ${path.relative(ROOT, NOTICES_FILE)}\n`);
}

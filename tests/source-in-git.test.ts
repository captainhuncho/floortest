import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// A route once worked on one computer only: an ignore rule meant for the local database folder also hid its source folder,
// so it was never in git and the button for it led nowhere on the live site.
const root = path.join(__dirname, "..");
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const walk = (dir: string): string[] =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));

// Only useful on a computer with ignored files lying around: a fresh copy, as on GitHub, never has one, so there this
// can't fail. The next test, which asks git about the rules themselves, is the guard there.
test("git ignores no file under src", () => {
  const ignored = git("ls-files", "--others", "--ignored", "--exclude-standard", "--", "src").split("\n").filter((f) => f && !f.endsWith(".DS_Store"));
  assert.deepEqual(ignored, []);
});

test("a data folder outside src is ignored, at any depth, and one in src isn't", () => {
  const ignored = (file: string) => spawnSync("git", ["check-ignore", "--quiet", "--no-index", file], { cwd: root }).status;
  for (const file of ["data/pg/1", "copy/data/pg/1", "mobile/data/pg/1"]) assert.equal(ignored(file), 0, file);
  for (const file of ["src/app/api/admin/data/route.ts", "src/data/x.ts"]) assert.equal(ignored(file), 1, file);
  // The website build reads its own list, with the same two lines.
  for (const file of [".gitignore", ".vercelignore"]) {
    const rules = fs.readFileSync(path.join(root, file), "utf8").split("\n");
    assert.equal(rules[rules.indexOf("data") + 1], "!src/**/data/", file);
  }
});

test("every /api address used in src has a route", () => {
  const files = walk("src").filter((f) => /\.tsx?$/.test(f));
  const routes = files
    // The catch-all answers "not found" to everything else, so it doesn't count as a route.
    .filter((f) => /^src\/app\/.*\/route\.tsx?$/.test(f) && f !== "src/app/api/[...path]/route.ts")
    .map((f) => f.replace(/^src\/app/, "").replace(/\/route\.tsx?$/, "").replace(/\/\([^)]+\)/g, ""))
    .map((p) => new RegExp(`^${p.split("/").map((s) => (s.startsWith("[...") ? ".+" : s.startsWith("[") ? "[^/]+" : s.replace(/\./g, "\\."))).join("/")}$`));
  const missing: string[] = [];
  let found = 0;
  // The routes themselves and the proxy name address prefixes, not links.
  for (const f of files.filter((f) => !f.startsWith("src/app/api/") && f !== "src/proxy.ts")) {
    for (const [address] of fs.readFileSync(path.join(root, f), "utf8").matchAll(/(?<=["'`])\/api(?:\/(?:\$\{[^}]*\}|[\w.-]+))+/g)) {
      found++;
      if (!routes.some((r) => r.test(address.replace(/\$\{[^}]*\}/g, "x")))) missing.push(`${f}: ${address}`);
    }
  }
  assert.ok(found > 50, `only ${found} addresses found: the search no longer works`);
  assert.deepEqual(missing, []);
});

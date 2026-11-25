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

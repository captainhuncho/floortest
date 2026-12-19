import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { testDataDir } from "./test-db";

process.env.DATA_DIR = testDataDir("ft-own-upload-wording-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

// The page can't import the server's line, so it keeps its own copy: both must stay the approved words.
test("the upload screen and the server say the same when nobody can tell whether a Projects track was saved", async () => {
  const { PROJECT_SAVE_UNKNOWN } = await import("../src/lib/library");
  const screen = readFileSync(new URL("../src/app/dashboard/collections/OwnerUpload.tsx", import.meta.url), "utf8");
  assert.ok(screen.includes(`"${PROJECT_SAVE_UNKNOWN}"`));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { testDataDir } from "./test-db";

process.env.DATA_DIR = testDataDir("ft-upload-words-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

// Upload words people see (owner, 13 Dec, board #566): Adding, Preparing…, Added; a refused file reads "Not added: …".
// Nothing a sender or receiver sees names viruses or scanning, emails included. Logs and staff screens keep the real words.
const NEVER = /virus|scann/i;

/** Wording that names the check, as people would read it (code names like `scanner` or `onScanned` aren't wording). */
const WORDING = /for viruses|virus[- ]check|virus scan|being scanned|scanning your|scanned for/i;
/** Lines only staff see: the ops incident when held uploads wait too long. */
const STAFF_ONLY = /waited over an hour for the virus check/;

/** Lines in a file that would show these words to a sender or receiver: not comments, logs or staff-only lines. */
function shownLines(file: string) {
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l) && !/recordIncident|console\./.test(l) && !STAFF_ONLY.test(l))
    .filter((l) => WORDING.test(l));
}

test("the messages a refused or waiting upload shows never name viruses or scanning", async () => {
  const { SCAN_REFUSED, SCAN_FAILED } = await import("../src/lib/scan");
  const { UPLOAD_HELD, UPLOAD_HELD_BUDGET } = await import("../src/lib/intake");
  assert.equal(SCAN_REFUSED, "Not added: this file couldn't be accepted. Try another file.");
  for (const m of [SCAN_FAILED, UPLOAD_HELD, UPLOAD_HELD_BUDGET]) assert.doesNotMatch(m, NEVER, m);
  assert.match(UPLOAD_HELD, /^Preparing…/);
  for (const m of [UPLOAD_HELD, UPLOAD_HELD_BUDGET]) assert.doesNotMatch(m, /minute|hour|tomorrow/i, "no time promise");
});

test("the upload screens and the held-upload emails never name viruses or scanning", () => {
  for (const file of [
    "src/app/[handle]/SubmitForm.tsx",
    "src/app/[handle]/TransferScreen.tsx",
    "src/app/[handle]/useTrackUpload.ts",
    "src/app/dashboard/send/FolderSend.tsx",
    "src/app/receipt/[token]/StemUpload.tsx",
    "src/lib/held-uploads.ts",
  ]) {
    assert.deepEqual(shownLines(file), [], file);
  }
});

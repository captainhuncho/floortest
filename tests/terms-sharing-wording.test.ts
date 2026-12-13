import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// The Terms are held on the earlier wording while the owner tests sharing (owner, 11 Dec 2026): with the "sharing"
// switch on, nobody is asked to accept new Terms, while Privacy and Cookies still follow the switch.
process.env.DATA_DIR = testDataDir("ft-terms-sharing-wording-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;

test("with sharing on, the Terms keep the earlier text and version, so an earlier acceptance still counts", async () => {
  const { q, now } = await import("../src/lib/db");
  const { setSwitch, switchOn } = await import("../src/lib/switches");
  const { LEGAL } = await import("../src/lib/legal");
  const { termsVersion, sharingWording } = await import("../src/lib/legal-sharing");
  const { currentTerms, forgetTerms, recordAcceptance, senderTermsState } = await import("../src/lib/terms-record");

  const admin = (await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at) VALUES ('admin@x.io', 'h', 'Admin', 'admin', 'free', 'label', 'UTC', ?) RETURNING id",
    now(),
  ))!.id;

  forgetTerms();
  const before = await currentTerms();
  await recordAcceptance({ email: "sender@x.io" }, "Sender", before);

  await setSwitch("sharing", true, admin);
  assert.equal(await switchOn("sharing"), true, "the sharing switch is on");
  assert.equal(await sharingWording(), true, "Privacy and Cookies still follow the switch");

  forgetTerms();
  const after = await currentTerms();
  assert.equal(after.hash, before.hash, "the Terms text does not change with the switch");
  assert.doesNotMatch(after.body, /Private sharing\. If the receiver's collection allows private sharing/);
  assert.equal(await termsVersion(), LEGAL.updated, "sign-up records the earlier Terms version");
  assert.equal((await senderTermsState("sender@x.io")).termsNeeded, false, "an earlier acceptance is not asked again");
});

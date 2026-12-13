import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// The Terms follow the "sharing" switch again (owner, 12 Dec 2026: "update the terms on the website still just don't
// push it to people yet"): with it on, the Terms show the sharing wording and new people accept that text, but anyone
// who accepted earlier Terms isn't asked again until the owner turns on "terms_reaccept".
process.env.DATA_DIR = testDataDir("ft-terms-sharing-wording-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;

test("with sharing on, the Terms show the sharing wording; an earlier acceptance still counts, a new sender accepts the new text", async () => {
  const { q, now } = await import("../src/lib/db");
  const { setSwitch, switchOn } = await import("../src/lib/switches");
  const { SHARING_LEGAL } = await import("../src/lib/legal-sharing");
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
  assert.notEqual(after.hash, before.hash, "the Terms text changes with the switch");
  assert.match(after.body, /Private sharing\. If the receiver's collection allows private sharing/);
  assert.equal(after.version, SHARING_LEGAL.updated);
  assert.equal(await termsVersion(), SHARING_LEGAL.updated, "sign-up records the sharing Terms version");
  assert.equal((await senderTermsState("sender@x.io")).termsNeeded, false, "an earlier acceptance is not asked again");
  const fresh = await senderTermsState("new-sender@x.io");
  assert.equal(fresh.termsNeeded, true, "someone who never accepted is asked");
  assert.equal(fresh.termsHash, after.hash, "and accepts the sharing text");
  const { row } = await recordAcceptance({ email: "new-sender@x.io" }, "New", after);
  assert.equal(row.hash, after.hash);

  await setSwitch("terms_reaccept", true, admin);
  assert.equal((await senderTermsState("sender@x.io")).termsNeeded, true, "with terms_reaccept on, the earlier acceptor is asked");
  await setSwitch("terms_reaccept", false, admin);
});

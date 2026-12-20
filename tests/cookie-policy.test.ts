import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// The Cookie Policy has its own date (owner, 19 Dec 2026). The date in src/lib/legal.ts is also the version of the Terms
// people accept, so a Cookie Policy change must never move it.
process.env.DATA_DIR = testDataDir("ft-cookie-policy-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;

const TERMS_VERSION = "15 November 2026";
const RECEIPT_LINE =
  "ft_receipt: remembers that this browser sent a track, or confirmed the sender's email with a code, so your receipts open in full. Strictly necessary. Lasts 30 days.";

test("the Cookie Policy lists ft_receipt under its own date, with sharing off and on, and the Terms version stays", async () => {
  const { q, now } = await import("../src/lib/db");
  const { setSwitch } = await import("../src/lib/switches");
  const { SHARING_LEGAL, termsVersion } = await import("../src/lib/legal-sharing");
  const { default: Cookies } = await import("../src/app/cookies/page");
  const admin = (await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at) VALUES ('admin@x.io', 'h', 'Admin', 'admin', 'free', 'label', 'UTC', ?) RETURNING id",
    now(),
  ))!.id;

  const dates: string[] = [];
  for (const sharing of [false, true]) {
    await setSwitch("sharing", sharing, admin);
    const { updated, sections } = (await Cookies()).props as { updated: string; sections: [string, string[]][] };
    const listed = sections.find(([title]) => title === "Cookies we set")![1];
    assert.equal(listed.filter((line) => line === RECEIPT_LINE).length, 1, `listed once, sharing ${sharing}`);
    assert.equal(listed.includes(SHARING_LEGAL.cookies[0]), sharing, `the sharing cookies follow the switch, sharing ${sharing}`);
    assert.equal(await termsVersion(), TERMS_VERSION, `nobody is asked to accept the Terms again, sharing ${sharing}`);
    dates.push(updated);
  }
  assert.equal(dates[0], dates[1], "one date, whatever the switch says");
  assert.notEqual(dates[0], TERMS_VERSION, "its own date, not the Terms'");
});

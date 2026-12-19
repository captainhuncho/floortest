import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// The Cookie Policy names what the cookie banner stores (owner's wording, 19 Dec 2026), and the Terms version people
// accept never moves with it.
process.env.DATA_DIR = testDataDir("ft-cookie-policy-consent-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;

test("the Cookie Policy lists ft_consent_floor and ft_consent_last, and the Terms version stays", async () => {
  const { termsVersion } = await import("../src/lib/legal-sharing");
  const { default: Cookies } = await import("../src/app/cookies/page");
  const { sections } = (await Cookies()).props as { sections: [string, string[]][] };
  const lines = (title: string) => sections.find(([t]) => t === title)![1];
  assert.ok(
    lines("Cookies we set").includes(
      "ft_consent_floor: remembers when you last chose Not now or opened Cookie settings, so an older Accept can't switch anything back on. Strictly necessary. Lasts 1 year.",
    ),
  );
  assert.ok(
    lines("Things stored in your browser (not cookies)").includes(
      "ft_consent_last: remembers the last cookie choice you made in this tab, so that choice is the one we keep. It's cleared when you close the tab.",
    ),
  );
  assert.equal(await termsVersion(), "15 November 2026");
});

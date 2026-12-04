import { test } from "node:test";
import assert from "node:assert/strict";
import { PUBLIC_DESCRIPTION, PRICING_DESCRIPTION, TRUST_DESCRIPTION, cspNonce, jsonLd, publicSiteJsonLd, showPublicJsonLd } from "../src/lib/seo";
import { readFileSync } from "node:fs";

test("public pages have distinct descriptions and canonicals", () => {
  const pricing = readFileSync(new URL("../src/app/pricing/page.tsx", import.meta.url), "utf8");
  const trust = readFileSync(new URL("../src/app/trust/page.tsx", import.meta.url), "utf8");
  assert.match(pricing, /description: PRICING_DESCRIPTION/);
  assert.match(trust, /description: TRUST_DESCRIPTION/);
  assert.match(pricing, /canonical: "\/pricing"/);
  assert.match(trust, /canonical: "\/trust"/);
  assert.equal(new Set([PUBLIC_DESCRIPTION, PRICING_DESCRIPTION, TRUST_DESCRIPTION]).size, 3);
});

test("structured data contains supported public facts and escapes script endings", () => {
  const data = publicSiteJsonLd("https://floortest.app");
  assert.deepEqual(data.map((item) => (item as { "@type": string })["@type"]), ["Organization", "WebSite"]);
  assert.match(jsonLd({ name: "</script><script>" }), /\\u003c\/script>/);
  assert.doesNotMatch(jsonLd({ name: "</script>" }), /<\/script>/);
});

test("structured data is limited to the production public host with a request nonce", () => {
  assert.equal(cspNonce("default-src 'self'; script-src 'self' 'nonce-abc123+/=' 'strict-dynamic'"), "abc123+/=");
  assert.equal(cspNonce("script-src 'self'"), null);
  assert.equal(showPublicJsonLd("floortest.app", "https://floortest.app", false, true), true);
  for (const [host, preview, production] of [["ops.floortest.app", false, true], ["floortest.app", true, true], ["floortest.app", false, false]] as const)
    assert.equal(showPublicJsonLd(host, "https://floortest.app", preview, production), false);
});

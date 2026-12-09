import test from "node:test";
import assert from "node:assert/strict";
import { conversionCounts, receiverClass, sourceClass } from "../src/lib/seo-conversions";

test("organic attribution requires a recognized search referrer, not a paid or ambiguous source", () => {
  assert.equal(sourceClass("ref: www.google.com"), "organic");
  assert.equal(sourceClass("ref: search.brave.com"), "organic");
  assert.equal(sourceClass("ref: google.com.evil.example"), "other");
  assert.equal(sourceClass("paid: click-id"), "other");
  assert.equal(sourceClass("google / organic"), "unknown");
  assert.equal(sourceClass(""), "unknown");
});

test("receiver stages exclude sender-only roles and keep ambiguous roles separate", () => {
  assert.equal(receiverClass("DJ", "invite"), "receiver");
  assert.equal(receiverClass("Artist / producer", "invite"), "other");
  assert.equal(receiverClass(null, "invite"), "unknown");
  assert.equal(receiverClass("producer_dj", "account"), "receiver");
  assert.equal(receiverClass("music_pro", "account"), "unknown");
  assert.deepEqual(conversionCounts([
    { source: "ref: google.com", role: "DJ", n: 2 },
    { source: "paid: click-id", role: "Curator / radio", n: 1 },
    { source: "", role: "Label / A&R", n: 1 },
    { source: "ref: bing.com", role: "Artist / producer", n: 4 },
    { source: "ref: bing.com", role: null, n: 3 },
  ], "invite"), { qualified: 4, likelyOrganic: 2, unattributed: 1, unknownRole: 3, senderOnly: 4 });
});

import { test } from "node:test";
import assert from "node:assert/strict";

// Names typed on the desk are cleaned the same way everywhere, and the crate file stays valid XML.
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");

test("folder and project names lose control and invisible characters", async () => {
  const { folderName } = await import("../src/lib/library");
  assert.equal(folderName("Ne\u0000w\u202E \u200Bset\n  two"), "Ne w set two");
  assert.throws(() => folderName("\u0000\u200B"));
});

test("a crate title with control characters still makes valid XML", async () => {
  const { xmlEsc } = await import("../src/lib/rekordbox");
  const out = `<TRACK Name="${xmlEsc("Ti\u0001tle & <b>\u0000")}"/>`;
  assert.equal(out, '<TRACK Name="Title &amp; &lt;b&gt;"/>');
  assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(out));
});

test("the cleaner: breaks become spaces, bidi marks stay, blank-looking text is empty", async () => {
  const { cleanText, cleanLines } = await import("../src/lib/clean-text");
  assert.equal(cleanText("Ada\nMensah\tB\r\nC", 100), "Ada Mensah B C");
  assert.equal(cleanText("a \u200B b", 100), "a b", "no double space once a hidden character goes");
  assert.equal(cleanText("abc\u200E א\u200F\u061C", 100), "abc\u200E א\u200F\u061C", "direction marks stay");
  for (const blank of ["\u3164", "\u2800\u2800", "\u115F\u1160", "\uFFA0", "\u200D\u200C", " \u200B "]) assert.equal(cleanText(blank, 100), "", JSON.stringify(blank));
  assert.equal(cleanText("\u3164A", 100), "\u3164A", "a filler next to a real letter is left alone");
  assert.equal(cleanLines("Hi\u0000\n\u202Ethere\n\nbye", 100), "Hi\nthere\n\nbye");
});

test("callout names and link labels are cleaned; a blank-looking callout name is refused", async () => {
  const { calloutName } = await import("../src/lib/callout-save");
  assert.equal(calloutName("Sum\u0000mer\u202E set"), "Summer set");
  assert.equal(calloutName("\u3164\u3164"), "");
});

test("JSON routes read their body through the shared size cap", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const bare: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f === "route.ts" && /\b(req|request)\.json\(\)/.test(readFileSync(p, "utf8"))) bare.push(p);
    }
  };
  walk("src/app/api");
  assert.deepEqual(bare.filter((p) => !p.includes("/v1/")), []);
});

test("waitlist names are saved as plain text", async () => {
  const { waitlistName } = await import("../src/lib/waitlist");
  assert.equal(waitlistName("A\u200Bd\uFEFFa\u202E\u0000 M"), "Ada M");
});

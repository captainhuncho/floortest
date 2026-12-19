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

test("every route reads its body through the shared size cap", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const bare: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f === "route.ts" && /\b(req|request)\.(json|text|formData|arrayBuffer|blob)\(/.test(readFileSync(p, "utf8"))) bare.push(p);
    }
  };
  walk("src/app");
  assert.deepEqual(bare, []);
});

test("waitlist names are saved as plain text", async () => {
  const { waitlistName } = await import("../src/lib/waitlist");
  assert.equal(waitlistName("A\u200Bd\uFEFFa\u202E\u0000 M"), "Ada M");
});

/** A black flag spelled out with hidden tag letters, as phones type the flags of England, Scotland and Wales. */
const flag = (region: string) => "\u{1F3F4}" + [...region].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("") + "\u{E007F}";

test("the flags of England, Scotland and Wales stay whole; loose tag characters go", async () => {
  const { cleanLines, cleanText } = await import("../src/lib/clean-text");
  for (const region of ["gbeng", "gbsct", "gbwls"]) {
    const f = flag(region);
    assert.equal(cleanText(`Ada ${f}`, 100), `Ada ${f}`, region);
    assert.equal(cleanLines(`Ada ${f}\n${f}`, 100), `Ada ${f}\n${f}`, region);
    assert.equal(cleanText(`Ada ${f}`, 10), "Ada", `${region}: never cut in half`);
  }
  assert.equal(cleanText("Ada\u{E0067}\u{E0062}", 100), "Ada");
});

test("a message keeps indentation, repeated spaces and tabs", async () => {
  const { cleanLines } = await import("../src/lib/clean-text");
  assert.equal(cleanLines("Set:\r\n  1.  Nova   Rios  \n\t2.  B\u0000\n\u200B\nend \n", 100), "Set:\n  1.  Nova   Rios\n\t2.  B\n\nend");
  assert.equal(cleanLines(" \n\u3164\n\t", 100), "");
  assert.equal(cleanLines("\n \n  1.  Nova\n  2.  Rios\n\n", 100), "  1.  Nova\n  2.  Rios", "the first line keeps its indentation");
  assert.equal(cleanLines("  first  ", 100), "first", "one line is trimmed");
  // The cut can leave only the first of several lines: cleaned again, it must come back the same.
  const cut = cleanLines("   Set list for tonight\n1. Nova", 15);
  assert.equal(cut, "Set list for");
  assert.equal(cleanLines(cut, 15), cut);
  assert.equal(cleanLines("one\u000btwo\u000cthree\u0085four", 100), "one two three four");
  const { cleanText } = await import("../src/lib/clean-text");
  assert.equal(cleanText("Ada\u000bMensah\u000cof\u0085Accra", 100), "Ada Mensah of Accra", "words never run together");
});

test("a file name never ends in half an emoji", async () => {
  const { safeName } = await import("../src/lib/rekordbox");
  assert.equal(safeName(`${"a".repeat(119)}😀`), "a".repeat(119));
  assert.doesNotThrow(() => encodeURIComponent(safeName(`old \uD83D name ${"b".repeat(200)}`)));
});

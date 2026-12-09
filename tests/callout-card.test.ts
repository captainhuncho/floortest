import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import jsQR from "jsqr";
import sharp from "sharp";
import { testDataDir } from "./test-db";

process.env.DATA_DIR = testDataDir("ft-callout-card-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;

const fields = {
  name: "Nadia Okoye", handle: "nadia", callout: "Villagers callout", details: "Afro house, Amapiano. 118–124 BPM",
  closes: "30 Nov", link: "floortest.app/nadia", target: "https://floortest.app/nadia",
};
const callout = { name: "Villagers", bpm_min: 118, bpm_max: 124, brief_wanted: "Warm rollers", brief_note: "private-looking note", closes_at: null, genres: "" };
const receiver = { name: "Nadia", handle: "nadia", tz: "UTC" };
/** The longest note allowed, in wide letters so it fills the most room. */
const NOTE_80 = "Warm-up house for Friday, send me rollers WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW".padEnd(80, "W");
const decode = async (png: Buffer, width: number) => {
  const { data, info } = await sharp(png).resize(width).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data;
};
const photo = () => sharp({ create: { width: 800, height: 600, channels: 3, background: "#884422" } }).jpeg().withExif({ IFD0: { Copyright: "secret-gps" } }).toBuffer();

test("story and square are the right size, and the QR reads as the printed link at phone size", async () => {
  const { renderCard, fitPhoto } = await import("../src/lib/callout-card/render");
  const tilted = await fitPhoto(await photo());
  assert.ok(tilted, "a big enough photo is used");
  for (const [format, height] of [["story", 1920], ["square", 1080]] as const) {
    for (const p of [tilted, null]) {
      const png = await renderCard(format, fields, p);
      const meta = await sharp(png).metadata();
      assert.deepEqual([meta.width, meta.height], [1080, height]);
      assert.equal(meta.exif, undefined, "no photo metadata carries over");
      assert.equal(await decode(png, 1080), fields.target, `${format} at full size`);
      const jpeg = await sharp(png).jpeg({ quality: 70 }).toBuffer();
      assert.equal(await decode(jpeg, 1080), fields.target, `${format} after a JPEG repost`);
    }
  }
});

test("hostile and very long text draws as text and stays on the card", async () => {
  const { renderCard } = await import("../src/lib/callout-card/render");
  const png = await renderCard("story", { ...fields, name: `<b>&'"</span>${"x".repeat(200)}`, callout: "<script>alert(1)</script>".repeat(10), details: "&amp;".repeat(100), link: "floortest.app/" + "a".repeat(30), target: "https://floortest.app/" + "a".repeat(30) }, null);
  assert.equal((await sharp(png).metadata()).height, 1920);
  assert.equal(await decode(png, 1080), "https://floortest.app/" + "a".repeat(30));
});

const NOTO = (name: string) => path.join(process.cwd(), "src/lib/callout-card/fonts", name);
const SERIF = NOTO("instrument-serif-italic-latin.ttf");
const shaped = async (text: string, cjk?: "jp" | "kr" | "sc" | "tc") => {
  const { layoutText } = await import("../src/lib/callout-card/shape");
  return layoutText(text, { house: SERIF, size: 100, cjk });
};
const inFont = (l: { glyphs: { file: string }[] }, file: string) => l.glyphs.some((g) => path.basename(g.file) === file);

test("every Latin-range character draws a real glyph, in the card's fonts or Noto", async () => {
  const { layoutText } = await import("../src/lib/callout-card/shape");
  const house = ["instrument-serif-italic-latin.ttf", "jetbrains-mono-400-latin.ttf", "jetbrains-mono-500-latin.ttf"].map(NOTO);
  for (const file of house) {
    for (let cp = 0x21; cp <= 0x24f; cp++) {
      if (/[\p{C}\p{Z}\p{M}]/u.test(String.fromCodePoint(cp))) continue;
      const l = await layoutText(String.fromCodePoint(cp), { house: file, size: 40 });
      assert.ok(l, `U+${cp.toString(16)} in ${path.basename(file)}`);
      assert.ok(l.glyphs.every((g) => g.id !== 0), `U+${cp.toString(16)} is not a box`);
    }
  }
  const half = await shaped("Kid ½");
  assert.ok(half && inFont(half, "NotoSans-Regular.ttf"), "a character the serif lacks moves to Noto");
});

test("each script is really shaped by its own font", async () => {
  const arabic = (await shaped("نادية"))!;
  assert.ok(inFont(arabic, "NotoSansArabic-Regular.ttf"));
  const { layoutText } = await import("../src/lib/callout-card/shape");
  const isolated = await Promise.all([..."نادية"].map((c) => layoutText(c, { house: SERIF, size: 100 })));
  assert.notDeepEqual(arabic.glyphs.map((g) => g.id).reverse(), isolated.map((l) => l!.glyphs[0].id), "letters join rather than standing alone");
  const hindi = (await shaped("कि"))!;
  assert.ok(inFont(hindi, "NotoSansDevanagari-Regular.ttf"));
  const parts = [(await shaped("क"))!.glyphs[0].id, (await shaped("ि"))!.glyphs.at(-1)!.id];
  assert.equal(hindi.glyphs[1].id, parts[0], "the vowel sign is reordered before the consonant");
  for (const [text, file] of [["สวัสดี", "NotoSansThai-Regular.ttf"], ["שלום", "NotoSansHebrew-Regular.ttf"], ["বাংলা", "NotoSansBengali-Regular.ttf"], ["தமிழ்", "NotoSansTamil-Regular.ttf"], ["Łukasz", "NotoSans-Regular.ttf"], ["Надя", "NotoSans-Regular.ttf"]] as const) {
    const l = await shaped(text);
    assert.ok(l && inFont(l, file) && l.glyphs.every((g) => g.id !== 0), text);
  }
  for (const [text, cjk, file] of [["ナディア", "jp", "NotoSansJP-Regular.otf"], ["나디아", "kr", "NotoSansKR-Regular.otf"], ["娜迪亚", "sc", "NotoSansSC-Regular.otf"], ["娜迪亞", "tc", "NotoSansTC-Regular.otf"]] as const) {
    const l = await shaped(text, cjk);
    assert.ok(l && inFont(l, file), text);
  }
});

test("Vietnamese draws without boxes in whichever font has it", async () => {
  const l = await shaped("Nguyễn Thị Ánh");
  assert.ok(l && l.glyphs.every((g) => g.id !== 0));
});

test("Hebrew reads right to left in glyph order", async () => {
  const l = (await shaped("של"))!;
  const lamed = (await shaped("ל"))!.glyphs[0].id;
  assert.equal(l.glyphs[0].id, lamed, "the last letter is drawn first, at the left");
});

test("right-to-left text mixed with Latin or number shapes it can't place falls back", async () => {
  for (const text of ["דני (DJ)", "Hello (مرحبا) World", "مرحبا (Hello) بكم", "שלום [world] עולם", "مرحبا 12:30 بكم", "128-140 موسيقى", "Hello مرحبا.", "أفرو 118–124 BPM", "ب2"]) assert.equal(await shaped(text), null, text);
});

test("digits and symbols whose place in right-to-left text isn't certain fall back", async () => {
  for (const text of ["مرحبا १ २ عالم", "مرحبا ๑ عالم", "مرحبا ১ عالم", "مرحبا ½¼ عالم", "אבג \u0482\u214f", "אבג \ua789", "אבג \ua78a", "אבג \ua92e", "אבג \uab5b", "אבג \u10fb"]) assert.equal(await shaped(text), null, text);
  for (const text of ["مرحبا ٢٠٢٦ عالم", "مرحبا ۲۰۲۶ عالم", "שלום 2026 עולם"]) assert.ok(await shaped(text), text);
});

test("one wide unbreakable character can't run off the card", async () => {
  const { renderCard } = await import("../src/lib/callout-card/render");
  const wide = `${"छ्".repeat(59)}छ`;
  for (const format of ["story", "square"] as const) {
    const withWide = await renderCard(format, { ...fields, details: wide }, null);
    const without = await renderCard(format, { ...fields, details: "" }, null);
    // Buffer.equals, not deepEqual: a diff of two full-size bitmaps takes minutes to print.
    assert.ok((await sharp(withWide).raw().toBuffer()).equals(await sharp(without).raw().toBuffer()), `the field is left out (${format})`);
  }
});

test("a name of invisible filler characters uses the handle", async () => {
  const { cardFields } = await import("../src/lib/callout-card/fields");
  for (const name of ["\u3164\u3164", "\u2800"]) assert.equal(cardFields({ ...receiver, name }, callout).name, "nadia");
});

test("no glyph ink is cut off at the edges of its box", async () => {
  const { drawText } = await import("../src/lib/callout-card/render");
  const { layoutText } = await import("../src/lib/callout-card/shape");
  const margin = 200;
  for (const text of ["Jacob", "Jeff", "Joy", "Ödön", "Ångström", "ẤẤẤẤẤ", "a\u0301\u0301\u0301\u0301", "عبدالله القحطاني", "اردو زبان", "ক্ষ্ম্র", "ख्रि कि"]) {
    const drawn = (await drawText(text, { file: SERIF }, 104, "#fff"))!;
    assert.ok(drawn, text);
    const layout = (await layoutText(text, { house: SERIF, size: 104 }))!;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width + margin * 2}" height="${layout.height + margin * 2}"><g fill="#fff" transform="translate(${margin} ${margin})">${layout.body}</g></svg>`;
    const { data, info } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const image = await sharp(drawn.input).metadata();
    const box = { left: margin - drawn.padLeft, top: margin - drawn.padTop, right: margin - drawn.padLeft + image.width!, bottom: margin - drawn.padTop + image.height! };
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] === 0) continue;
      assert.ok(x >= box.left && x < box.right && y >= box.top && y < box.bottom, `${text}: ink at ${x},${y} outside ${JSON.stringify(box)}`);
    }
  }
});

test("Arabic decimal and thousands separators fall back", async () => {
  assert.equal(await shaped("مرحبا ٫٬ مرحبا"), null);
  assert.equal(await shaped("مرحبا ١٬٠٠٠"), null);
});

test("a name of only a grapheme joiner or object placeholder uses the handle", async () => {
  const { cardFields } = await import("../src/lib/callout-card/fields");
  for (const name of ["\u034f", "\u034f\u034f", "\ufffc"]) assert.equal(cardFields({ ...receiver, name }, callout).name, "nadia");
});

test("in right-to-left text a mark that doesn't sit on a right-to-left letter falls back", async () => {
  for (const text of ["\u093e \u05d0\u05d1", "\u09be \u05d0\u05d1", "\u0bbe \u05d0\u05d1", "\u0903 \u05d0\u05d1", "\u05d0\u05d1 \u0301", "\u05d0\u05d1\u093e"]) assert.equal(await shaped(text), null, text);
  assert.ok(await shaped("\u05e9\u05b8\u05c1\u05dc\u05d5\u05b9\u05dd"));
  assert.ok(await shaped("\u0645\u064f\u062d\u064e\u0645\u0651\u064e\u062f"));
});

test("no block's ink touches another block, the glass panel or the card's edges, in every format, theme and kind", async () => {
  const { stackText } = await import("../src/lib/callout-card/render");
  const { cardFields } = await import("../src/lib/callout-card/fields");
  const heavy = ["Ỗ̃̃", "Ǻ̈́", "Ẫ̃́", "Á̂̃̈", "กั้๊๋",
    "ẫ̵̙̭ Ặ͇̦̾̏ ĝ Ā̠", "Ạ PŞỀęt̤ͭ Ā̭̼́̅ ỡ̢͎̯", "Jacob Jeff", "Nadia", "W".repeat(60)];
  const sizes = { story: { width: 1080, height: 1920 }, square: { width: 1080, height: 1080 } } as const;
  for (const format of ["story", "square"] as const) for (const theme of ["night", "day"] as const) for (const linkOnly of [false, true]) {
    const { width, height } = sizes[format];
    for (const text of heavy) for (const [name, title, wanted, bpm, note] of [[text, "", "", null, ""], [text, text, text, 120, ""], ["Nadia", text, text, 120, ""], ["Nadia", text, text, 120, text], [text, text, text, 120, NOTE_80]] as const) {
      const card = cardFields({ ...receiver, name }, { ...callout, name: title, brief_wanted: wanted, bpm_min: bpm, bpm_max: bpm, closes_at: Date.UTC(2026, 11, 12) }, note);
      const { texts, shapes, panel } = await stackText(format, card, theme, linkOnly);
      const owner = new Uint16Array(width * height);
      shapes.forEach((sh, i) => {
        for (let y = sh.box.y; y < sh.box.y + sh.box.h; y++) for (let x = sh.box.x; x < sh.box.x + sh.box.w; x++) owner[y * width + x] = 1000 + i;
      });
      for (const [index, { what, drawn, left, top }] of texts.entries()) {
        const { data, info } = await sharp(drawn.input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const x0 = Math.round(left - drawn.padLeft);
        const y0 = Math.round(top - drawn.padTop);
        for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
          if (data[(y * info.width + x) * 4 + 3] === 0) continue;
          const cx = x0 + x;
          const cy = y0 + y;
          const where = `${format} ${theme} ${linkOnly ? "link" : "callout"} ${JSON.stringify([name, title, wanted])} ${what} at ${cx},${cy}`;
          assert.ok(cx >= 0 && cx < width && cy >= 0 && cy < height, `${where}: off the card`);
          assert.ok(cy < panel.y, `${where}: on the glass panel (from ${panel.y})`);
          if (format === "story") assert.ok(cy >= 250, `${where}: above the story's safe area (y250)`);
          const was = owner[cy * width + cx];
          const onItsPill = what === "pill-text" && was >= 1000;
          assert.ok(was === 0 || was === index + 1 || onItsPill, `${where}: on ${was >= 1000 ? "the pill" : texts[was - 1]?.what}`);
          owner[cy * width + cx] = index + 1;
        }
      }
    }
  }
});

test("pure right-to-left text, brackets, a period and whole-word numbers keep their order and spaces", async () => {
  const closingShape = (await shaped("ب)"))!.glyphs[0].id;
  assert.equal((await shaped("مرحبا (بكم)"))!.glyphs[0].id, closingShape, "the bracket at the end is on the left and mirrored");
  const period = (await shaped("مرحبا."))!;
  assert.equal(period.glyphs[0].id, (await shaped("ب."))!.glyphs[0].id, "the period ends the sentence on the left");
  const middle = (await shaped("مرحبا 128 بكم"))!;
  const digits = (await shaped("128"))!;
  assert.equal(middle.glyphs.length, (await shaped("مرحبا"))!.glyphs.length + (await shaped("بكم"))!.glyphs.length + digits.glyphs.length + 2, "both spaces stay");
  assert.equal(new Set(middle.glyphs.map((g) => g.file)).size <= 2, true);
});

test("a field that can't be drawn keeps its BPM", async () => {
  const { renderCard } = await import("../src/lib/callout-card/render");
  const mixed = await renderCard("story", { ...fields, details: "أفرو 118–124 BPM", bpm: "118–124 BPM" }, null);
  const plain = await renderCard("story", { ...fields, details: "118–124 BPM", bpm: "118–124 BPM" }, null);
  assert.ok((await sharp(mixed).raw().toBuffer()).equals(await sharp(plain).raw().toBuffer()));
});

test("shared punctuation and marks in a non-Latin line draw from a font that has them", async () => {
  for (const text of ["ミュージック", "東京ミュージック", "ジャズ・バー", "「ナディア」、東京。", "ナ〜！？"]) {
    const l = await shaped(text, "jp");
    assert.ok(l, text);
    assert.ok(l.glyphs.every((g) => g.id !== 0) && !inFont(l, "NotoSans-Regular.ttf"), text);
  }
  const samples = [["نادية", "،؛؟"], ["שלום", "׃"], ["नादिया", "।॥"], ["বাংলা", "।"], ["தமிழ்", ""], ["สวัสดี", "฿"], ["ナディア", "、。・ー"], ["나디아", "、。"], ["娜迪亚", "，。"]] as const;
  const ascii = Array.from({ length: 0x5e }, (_, i) => String.fromCharCode(0x21 + i)).filter((c) => !/[\p{L}\p{N}]/u.test(c));
  for (const [word, own] of samples) for (const ch of [...own, ...ascii, "–", "—", "…", "’"]) {
    const l = await shaped(`${word}${ch}`, /[가-힣]/.test(word) ? "kr" : /[ぁ-ヿ]/.test(word) ? "jp" : undefined);
    assert.ok(l && l.glyphs.every((g) => g.id !== 0), `${word} + U+${ch.codePointAt(0)!.toString(16)}`);
  }
  for (let cp = 0x3000; cp <= 0x30ff; cp++) {
    const ch = String.fromCodePoint(cp);
    if (!/[\p{Script=Common}]/u.test(ch) || /[\p{Z}\p{C}]/u.test(ch)) continue;
    assert.ok(await shaped(`ナ${ch}`, "jp"), `U+${cp.toString(16)}`);
  }
});

test("numbers read in the right order inside right-to-left text", async () => {
  for (const year of ["٢٠٢٦", "۲۰۲۶", "2026"]) {
    for (const lead of year === "2026" ? ["نادية", "שלום"] : ["نادية"]) {
      const ids = (await shaped(`${lead} ${year}`))!.glyphs.slice(0, 4).map((g) => g.id);
      assert.equal(ids[0], ids[2], `${year} after ${lead} reads 2,0,2`);
      assert.notEqual(ids[0], ids[1], `${year} after ${lead}`);
      assert.notEqual(ids[0], ids[3], `${year} after ${lead} ends in 6, not 2`);
    }
    const alone = (await shaped(year))!.glyphs.map((g) => g.id);
    assert.equal(alone[0], alone[2], `${year} alone`);
    assert.notEqual(alone[3], alone[0], `${year} alone ends in 6`);
  }
});

test("joiners can't hide stacked marks", async () => {
  assert.equal(await shaped(`ب${"\u06d6\u06d7\u06d8\u06d9\u200d".repeat(20)}ب`), null);
  assert.equal(await shaped(`ب${"\u06d6\u200c".repeat(6)}`), null);
  assert.ok(await shaped("می\u200cخواهم"), "a real Persian joiner still draws");
});

test("a photo in any format but JPEG, PNG or WebP is skipped", async () => {
  const { fitPhoto } = await import("../src/lib/callout-card/render");
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><rect width="900" height="900"/></svg>');
  assert.equal(await fitPhoto(svg), null);
  const base = sharp({ create: { width: 900, height: 900, channels: 3, background: "#884422" } });
  assert.equal(await fitPhoto(await base.clone().tiff().toBuffer()), null);
  assert.equal(await fitPhoto(await base.clone().gif().toBuffer()), null);
  for (const encoded of [base.clone().jpeg(), base.clone().png(), base.clone().webp()]) assert.ok(await fitPhoto(await encoded.toBuffer()));
});

test("too many fonts, missing glyphs, stacked marks and huge strings can't be drawn", async () => {
  assert.equal(await shaped("Abc نادية שלום"), null, "three font files");
  assert.equal(await shaped("ᚠᚢᚦ"), null, "a script with no font");
  assert.equal(await shaped(`a${"́".repeat(5)}`), null, "stacked marks");
  assert.ok(await shaped(`a${"́".repeat(2)}`));
  assert.equal(await shaped("สวัสดี".repeat(200)), null, "over the glyph cap");
});

test("fields keep every language, drop emoji, and only an empty name uses the handle", async () => {
  const { cardFields } = await import("../src/lib/callout-card/fields");
  for (const name of ["نادية", "ナディア", "Łukasz", "José"]) assert.equal(cardFields({ ...receiver, name }, callout).name, name);
  assert.equal(cardFields({ ...receiver, name: "Nadia 🎧" }, callout).name, "Nadia");
  for (const name of ["🎧", "👩‍🎤", "1️⃣", "🇬🇧", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "❤️"]) assert.equal(cardFields({ ...receiver, name }, callout).name, "nadia", name);
  assert.equal(cardFields({ ...receiver, name: "ナディア" }, callout).cjk, "jp");
  assert.equal(cardFields({ ...receiver, name: "娜迪", tz: "Asia/Taipei" }, callout).cjk, "tc");
  assert.equal(cardFields({ ...receiver, name: "娜迪" }, callout).cjk, "sc");
});

test("a name that can't be drawn prints the handle, an RTL name leaves link and QR alone", async () => {
  const { renderCard } = await import("../src/lib/callout-card/render");
  const handleOnly = await renderCard("story", { ...fields, name: fields.handle }, null);
  const undrawable = await renderCard("story", { ...fields, name: "ᚠᚢᚦ" }, null);
  assert.ok((await sharp(undrawable).raw().toBuffer()).equals(await sharp(handleOnly).raw().toBuffer()));
  const footer = (png: Buffer) => sharp(png).extract({ left: 0, top: 1500, width: 1080, height: 420 }).raw().toBuffer();
  const rtl = await renderCard("story", { ...fields, name: "نادية", callout: fields.callout }, null);
  assert.equal(await decode(rtl, 1080), fields.target);
  const ltr = await renderCard("story", { ...fields, name: "Nadia" }, null);
  assert.deepEqual(await footer(rtl), await footer(ltr), "printed link and QR don't move");
});

test("every language fits the card in both formats and the QR still reads", async () => {
  const { renderCard } = await import("../src/lib/callout-card/render");
  const samples = ["نادية أوكوي", "नादिया ओकोये", "สวัสดีครับ", "שלום עולם", "ナディア・オコイエ", "나디아 오코예", "娜迪亚奥科耶", "Łukasz Nguyễn Надя"];
  for (const format of ["story", "square"] as const) {
    for (const text of samples) {
      const png = await renderCard(format, { ...fields, name: text.repeat(4), callout: text.repeat(6), details: text.repeat(12), cjk: /[ぁ-ヿ]/.test(text) ? "jp" : /[가-힣]/.test(text) ? "kr" : "sc" }, null);
      assert.equal(await decode(png, 1080), fields.target, `${format} ${text}`);
    }
  }
});

test("200 renders don't grow memory", async () => {
  const { renderCard } = await import("../src/lib/callout-card/render");
  const card = { ...fields, name: "ナディア", callout: "نادية", details: "สวัสดี", cjk: "jp" as const };
  await renderCard("square", card, null);
  const before = process.memoryUsage();
  for (let i = 0; i < 200; i++) await renderCard("square", card, null);
  global.gc?.();
  const after = process.memoryUsage();
  assert.ok(after.arrayBuffers - before.arrayBuffers < 16 * 1024 * 1024, `grew ${(after.arrayBuffers - before.arrayBuffers) / 1e6} MB`);
});

test("direction and control characters are stripped", async () => {
  const { cleanText } = await import("../src/lib/callout-card/render");
  assert.equal(cleanText("Na‮dia⁦\u0007 Ok​oye"), "Na dia Ok oye");
});

test("the card prints only what the public page shows, and one link", async () => {
  const { cardFields } = await import("../src/lib/callout-card/fields");
  const plain = cardFields(receiver, callout);
  assert.ok(!JSON.stringify(plain).includes("private-looking note"));
  assert.ok(!/Techno|House/i.test(plain.details), "default genres aren't presented as the receiver's");
  assert.equal(plain.details, "118–124 BPM");
  assert.equal(`https://${plain.link}`.replace("https://", ""), plain.target.replace(/^https?:\/\//, ""));
  const own = cardFields(receiver, { ...callout, genres: JSON.stringify(["Afro house", "Amapiano"]) });
  assert.equal(own.details, "Afro house, Amapiano · 118–124 BPM");
});

test("a photo that's too small or not an image is skipped", async () => {
  const { fitPhoto, PHOTO_SLOT } = await import("../src/lib/callout-card/render");
  const small = await sharp({ create: { width: PHOTO_SLOT - 1, height: 900, channels: 3, background: "#000" } }).png().toBuffer();
  assert.equal(await fitPhoto(small), null);
  assert.equal(await fitPhoto(new TextEncoder().encode("not an image")), null);
});

test("one open rule for the public page and the card", async () => {
  const { calloutBlock } = await import("../src/lib/desk");
  const open = { paused_at: null, pause_until: null, email_verified_at: 1 };
  const live = { closes_at: null, full_at: null };
  assert.equal(calloutBlock(open, live, false), null);
  assert.equal(calloutBlock({ ...open, email_verified_at: null }, live, false), "not_open", "an unconfirmed account's link isn't open yet");
  assert.equal(calloutBlock({ paused_at: 1, pause_until: null, email_verified_at: 1 }, live, false), "paused");
  assert.equal(calloutBlock(open, { closes_at: 1, full_at: null }, false), "closed");
  assert.equal(calloutBlock(open, { closes_at: null, full_at: 1 }, false), "full");
  assert.equal(calloutBlock(open, live, true), "unavailable");
  const page = fs.readFileSync(path.join(process.cwd(), "src/app/[handle]/page.tsx"), "utf8");
  assert.match(page, /calloutBlock\(receiver, collection, full\)/);
});

test("the route is owner-only, has fixed inputs, and asks for named columns", () => {
  const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/callout-card/[id]/route.ts"), "utf8");
  assert.ok(!/SELECT \*|activeCollection|collectionOf/.test(route));
  assert.match(route, /FROM collections WHERE id = \? AND user_id = \?/);
  assert.match(route, /if \(await viewingAs\(\)\) return notFound\(\)/);
  assert.match(route, /if \(user\.role !== "owner"\) return notFound\(\)/);
  assert.match(route, /email_verified_at/);
  assert.match(route, /\/\^\\d\{1,15\}\$\//);
  assert.match(route, /\["story", "square"\]/);
  assert.match(route, /allow\("callout-card", String\(user\.id\)/);
  assert.match(route, /private, no-store/);
  // The photo read (held-back check, size cap, timeout) lives in photo.ts, shared with the app's card route.
  assert.match(route, /import \{ photoFrom \} from "@\/lib\/callout-card\/photo"/);
  assert.match(fs.readFileSync(path.join(process.cwd(), "src/lib/callout-card/photo.ts"), "utf8"), /quarantined\(key\)/);
  assert.ok(!/withMetadata|keepMetadata/.test(fs.readFileSync(path.join(process.cwd(), "src/lib/callout-card/render.ts"), "utf8")));
});

test("Inter is used only by the server renderer and never served", () => {
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx|css)$/.test(e.name) && fs.readFileSync(p, "utf8").includes("Inter-Bold")) hits.push(path.relative(process.cwd(), p));
    }
  };
  walk(path.join(process.cwd(), "src"));
  assert.deepEqual(hits.sort(), ["src/lib/callout-card/render.ts"]);
  assert.equal(fs.existsSync(path.join(process.cwd(), "public/fonts/Inter-Bold.ttf")), false);
  assert.match(fs.readFileSync(path.join(process.cwd(), "src/lib/callout-card/render.ts"), "utf8"), /^import "server-only";/);
});

test("the owner's note prints on both cards, cleaned, and still leaves the QR readable", async () => {
  const { renderCard, stackText, NOTE_MAX } = await import("../src/lib/callout-card/render");
  const { cardFields } = await import("../src/lib/callout-card/fields");
  const client = await import("../src/app/dashboard/collections/callout-card");
  assert.equal(client.NOTE_MAX, NOTE_MAX, "the sheet and the route allow the same length");
  assert.equal(NOTE_80.length, NOTE_MAX);
  const plain = cardFields(receiver, callout);
  const noted = cardFields(receiver, callout, "  Out Friday ‮🔥 send rollers\n ");
  assert.equal(plain.note, "");
  assert.equal(noted.note, "Out Friday send rollers", "emoji, controls and direction overrides out, spaces tidied");
  for (const format of ["story", "square"] as const) {
    const withNote = await stackText(format, cardFields(receiver, callout, NOTE_80));
    assert.ok(withNote.texts.some((t) => t.what === "note"), `${format}: the note is placed`);
    const png = await renderCard(format, cardFields(receiver, callout, NOTE_80), null);
    assert.equal(await decode(png, 1080), plain.target, `${format}: QR still reads with the longest note`);
  }
});

test("on the square card the note takes the callout line; on the story it has its own line", async () => {
  const { stackText } = await import("../src/lib/callout-card/render");
  const crowded = { ...fields, name: "W".repeat(40), callout: "W".repeat(60), details: "W".repeat(200), note: NOTE_80 };
  assert.deepEqual((await stackText("square", crowded)).texts.map((t) => t.what), ["name", "note", "pill-text"]);
  assert.deepEqual((await stackText("story", crowded)).texts.map((t) => t.what), ["name", "callout", "details", "note", "pill-text"]);
  const story = await stackText("story", crowded);
  const note = story.texts.find((t) => t.what === "note")!;
  assert.equal(note.top, 1150, "the story note sits between the pill and the panel");
  assert.ok(note.top + note.drawn.height <= story.panel.y);
});

test("no closing date drops the pill, no genres drops the details line, and the rest stay where they are", async () => {
  const { stackText } = await import("../src/lib/callout-card/render");
  const full = await stackText("story", fields);
  const bare = await stackText("story", { ...fields, closes: "", details: "" });
  assert.deepEqual(full.texts.map((t) => t.what), ["name", "callout", "details", "pill-text"]);
  assert.deepEqual(bare.texts.map((t) => t.what), ["name", "callout"]);
  assert.equal(bare.shapes.length, 0, "no pill");
  const top = (r: typeof full, what: string) => r.texts.find((t) => t.what === what)!.top;
  assert.equal(top(bare, "name"), top(full, "name"));
  assert.equal(top(bare, "callout"), top(full, "callout"));
});

test("a long name shrinks to the minimum, then wraps to two centred lines; a link card has one line instead of the callout", async () => {
  const { stackText, LINK_ONLY_LINE } = await import("../src/lib/callout-card/render");
  const short = (await stackText("story", fields)).texts[0].drawn;
  const long = (await stackText("story", { ...fields, name: "Wolfgang Amadeus Mozart Wolfgang Amadeus" })).texts[0].drawn;
  assert.equal(short.height, 75, "a short name is one line at 75");
  assert.equal(long.height, 64 * 2, "a long one is two lines at the 64 minimum");
  const square = (await stackText("square", { ...fields, name: "Wolfgang Amadeus Mozart Wolfgang Amadeus" })).texts[0].drawn;
  assert.equal(square.height, 51 * 2);
  const link = await stackText("story", fields, "night", true);
  assert.deepEqual(link.texts.map((t) => t.what), ["name", "line"]);
  assert.equal(link.shapes.length, 0);
  assert.equal(link.texts[0].drawn.height, 85);
  assert.equal((await stackText("square", fields, "night", true)).texts[0].drawn.height, 69);
  assert.equal(LINK_ONLY_LINE, "Send me your tracks");
});

test("the card with no photo, in day and night, still reads as the printed link", async () => {
  const { renderCard } = await import("../src/lib/callout-card/render");
  for (const theme of ["night", "day"] as const) for (const format of ["story", "square"] as const) {
    assert.equal(await decode(await renderCard(format, fields, null, theme), 1080), fields.target, `${format} ${theme}`);
    assert.equal(await decode(await renderCard(format, fields, null, theme, true), 1080), fields.target, `${format} ${theme} link card`);
  }
});

test("a genre list too long for its line shows the first two and +N, centred within the cap", async () => {
  const { stackText } = await import("../src/lib/callout-card/render");
  const genres = ["Afro House", "Amapiano", "Deep House", "Tech House", "Melodic Techno", "Organic House"];
  const long = { ...fields, genres, bpm: "118–124 BPM", details: `${genres.join(", ")} · 118–124 BPM` };
  const story = (await stackText("story", long)).texts.find((t) => t.what === "details")!;
  const square = (await stackText("square", long)).texts.find((t) => t.what === "line")!;
  const twoPlus = (await stackText("story", { ...long, genres: [], details: "Afro House, Amapiano +4 · 118–124 BPM" })).texts.find((t) => t.what === "details")!;
  assert.ok((await sharp(story.drawn.input).raw().toBuffer()).equals(await sharp(twoPlus.drawn.input).raw().toBuffer()), "story shows the first two genres and +4");
  const squareTwoPlus = (await stackText("square", { ...long, genres: [], bpm: "", details: "Afro House, Amapiano +4" })).texts.find((t) => t.what === "line")!;
  assert.ok((await sharp(square.drawn.input).raw().toBuffer()).equals(await sharp(squareTwoPlus.drawn.input).raw().toBuffer()), "square keeps the callout and the first two genres, +4, and drops the BPM before the genres");
  for (const [line, cap, width] of [[story, 840, 1080], [square, 900, 1080]] as const) {
    const ink = line.drawn.width - 8; // TEXT_BLEED
    assert.ok(ink <= cap, `${line.what} stays within ${cap}px`);
    assert.ok(Math.abs(line.left - (width - ink) / 2) <= 1, "centred");
  }
  const fits = (await stackText("story", { ...fields, genres: ["Afro house", "Amapiano"], details: "Afro house, Amapiano · 118–124 BPM" })).texts.find((t) => t.what === "details")!;
  const whole = (await stackText("story", { ...fields, details: "Afro house, Amapiano · 118–124 BPM" })).texts.find((t) => t.what === "details")!;
  assert.ok((await sharp(fits.drawn.input).raw().toBuffer()).equals(await sharp(whole.drawn.input).raw().toBuffer()), "a line that fits is drawn whole");
});

test("with no profile picture both Night and Day cards are plain black; a photo keeps the Day look", async () => {
  const { renderCard, fitPhoto } = await import("../src/lib/callout-card/render");
  const corner = async (png: Buffer) => [...(await sharp(png).extract({ left: 10, top: 10, width: 1, height: 1 }).removeAlpha().raw().toBuffer())];
  for (const format of ["story", "square"] as const) {
    for (const theme of ["night", "day"] as const) {
      assert.deepEqual(await corner(await renderCard(format, fields, null, theme)), [0x10, 0x11, 0x0f], `plain black (${format}, ${theme})`);
    }
  }
  const withPhoto = await renderCard("story", fields, await fitPhoto(await photo()), "day");
  assert.notDeepEqual(await corner(withPhoto), [0x10, 0x11, 0x0f], "a photo still fills a Day card");
});

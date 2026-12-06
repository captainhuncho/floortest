import "server-only";
import path from "node:path";
import QRCode from "qrcode";
import sharp, { type OverlayOptions } from "sharp";
import { layoutText, shortenGraphemes, TEXT_BLEED, type CjkFont } from "./shape";

export type CardFormat = "story" | "square";
export type CardTheme = "night" | "day";
/** `closes` is the closing day as "12 Dec" (the pill prints it in capitals); empty when there's no closing date. */
export type CardFields = { name: string; handle: string; callout: string; note?: string; details: string; genres?: string[]; bpm?: string; closes: string; link: string; target: string; cjk?: CjkFont };
/** A photo ready for the card: upright, at most PHOTO_MAX on its longer side. `small` means under the card's width, so it's drawn blurred. */
export type FittedPhoto = { data: Buffer; small: boolean };

/** The longest line of their own words a person can add to the card, in characters as people count them. */
export const NOTE_MAX = 80;

/** The smallest photo side the card uses; smaller photos are skipped. */
export const PHOTO_SLOT = 438;
const PHOTO_MAX = 2048;
const SHARP_BLUR_SMALL = 14;
const GLASS_BLUR = 24;
const MAX_PHOTO_PIXELS = 40_000_000;
const PHOTO_FORMATS: readonly string[] = ["jpeg", "png", "webp"];
const SHARP_SECONDS = 5;
const QR_QUIET_MODULES = 4;
const QR_MIN_MODULE = 6;
const NAME_MAX_CHARS = 40;
const CAP_CENTRE = 0.615;
/** The link-only card's one line (owner approved, 6 Dec). */
export const LINK_ONLY_LINE = "Send me your tracks";

const LIME = "#d5ff48";
const ON_LIME = "#10110f";
const THEMES = {
  night: { field: "#10110f", scrim: "10,11,9", text: "#f1f1eb", mute: "rgba(241,241,235,0.72)", accent: LIME, initials: "rgba(241,241,235,0.08)", glass: "rgba(30,31,27,0.55)", edge: "rgba(255,255,255,0.14)" },
  day: { field: "#fafaf6", scrim: "250,250,246", text: "#0d0e0b", mute: "rgba(13,14,11,0.66)", accent: "#4a6400", initials: "rgba(13,14,11,0.08)", glass: "rgba(255,255,255,0.6)", edge: "rgba(0,0,0,0.08)" },
} as const;
type Theme = (typeof THEMES)[CardTheme];

type Box = { x: number; y: number; w: number; h: number };
type Pill = Box & { r: number; size: number; tracking: number };
type Panel = Box & { r: number; qr: { dx: number; dy: number; size: number }; scan: { dx: number; dy: number; size: number }; link: { dx: number; dy: number; size: number }; brand: { dx: number; dy: number; mark: number; size: number } };
/**
 * Boxes from the owner's locked hero spec ("smaller by a third", 6 Dec). The name is a third smaller again (owner, 6 Dec try: "cut it down 1/3"). y is the top of each text box; the name grows
 * upward from its bottom line, so a two-line name never pushes the rest down.
 */
const LAYOUT = {
  story: {
    width: 1080, height: 1920, margin: 64, scrim: { y: 550, h: 1370 },
    name: { bottom: 942, size: 75, min: 64, tracking: -1.67 },
    linkName: { bottom: 1108, size: 85, min: 64, tracking: -1.67 },
    callout: { y: 960, size: 40 },
    details: { y: 1016, size: 32, cap: 840 },
    pill: { x: 380, y: 1066, w: 320, h: 52, r: 26, size: 23, tracking: 2 } as Pill,
    linkLine: { y: 1130, size: 38 },
    note: { y: 1150, size: 32 },
    panel: { x: 64, y: 1250, w: 952, h: 330, r: 44, qr: { dx: 40, dy: 40, size: 250 }, scan: { dx: 330, dy: 80, size: 40 }, link: { dx: 330, dy: 150, size: 30 }, brand: { dx: 330, dy: 225, mark: 38, size: 27 } } as Panel,
    initials: { y: 150, size: 700 },
    glow: { cy: 640, r: 720 },
  },
  square: {
    width: 1080, height: 1080, margin: 56, scrim: { y: 300, h: 780 },
    name: { bottom: 521, size: 61, min: 51, tracking: -1.33 },
    linkName: { bottom: 521, size: 69, min: 51, tracking: -1.33 },
    callout: null,
    details: { y: 540, size: 27, cap: 900 },
    pill: { x: 390, y: 590, w: 300, h: 44, r: 22, size: 20, tracking: 2 } as Pill,
    linkLine: { y: 540, size: 27 },
    note: null,
    panel: { x: 56, y: 720, w: 968, h: 304, r: 44, qr: { dx: 26, dy: 26, size: 252 }, scan: { dx: 320, dy: 70, size: 36 }, link: { dx: 320, dy: 136, size: 26 }, brand: { dx: 320, dy: 205, mark: 34, size: 24 } } as Panel,
    initials: { y: 40, size: 480 },
    glow: { cy: 330, r: 520 },
  },
};

const CARD_DIR = path.join(process.cwd(), "src/lib/callout-card");
/** The real FloorTest crest, the same file the site's logo uses. */
const CREST = path.join(process.cwd(), "public/brand/crest.svg");
const FONTS = {
  serif: { file: path.join(CARD_DIR, "fonts/instrument-serif-italic-latin.ttf") },
  mono: { file: path.join(CARD_DIR, "fonts/jetbrains-mono-400-latin.ttf") },
  monoMedium: { file: path.join(CARD_DIR, "fonts/jetbrains-mono-500-latin.ttf") },
  sansBold: { file: path.join(process.cwd(), "src/app/fonts/Inter-Bold.ttf") },
};
/** The spec's lighter lines (callout, details, link-only line) are JetBrains Mono: the owner kept the existing fonts (6 Dec), and the repo has only Inter Bold. */
const SANS = { semibold: FONTS.monoMedium, medium: FONTS.monoMedium, regular: FONTS.mono };
type Font = (typeof FONTS)[keyof typeof FONTS];
type TextOptions = { width?: number; maxLines?: number; cjk?: CjkFont; tracking?: number; lineHeight?: number; centre?: boolean };

/** `width` and `height` are the text's box for layout; the image is larger by the padding, so no ink is cut. */
type Drawn = { input: Buffer; width: number; height: number; padLeft: number; padTop: number; padRight: number; padBottom: number };
const INK_MARGIN = 2;
/** Where to composite a drawn text so its box, not its padding, sits at left and top. */
const at = (drawn: Drawn, left: number, top: number): OverlayOptions => ({ input: drawn.input, left: Math.round(left - drawn.padLeft), top: Math.round(top - drawn.padTop) });
/** The drawn width of a text, without the spare bleed every line carries. */
const inkWidth = (d: Drawn) => d.width - TEXT_BLEED;

const JOINING_SCRIPTS = "\\p{Script=Arabic}\\p{Script=Devanagari}\\p{Script=Bengali}\\p{Script=Tamil}";
const JOINS_BEFORE = new RegExp(`[${JOINING_SCRIPTS}]$`, "u");
const JOINS_AFTER = new RegExp(`^[${JOINING_SCRIPTS}]`, "u");
const ZERO_WIDTH_JOINER = /[‌‍]/;
const KEYCAP = /[0-9#*]️?⃣/gu;
const EMOJI = /(?![©®™])\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|\p{Variation_Selector}|[\u{e0020}-\u{e007f}]|[\u20e3\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0\ufffc]/gu;

/** Emoji, control and direction-override characters out, so a name can't reorder or hide what's printed. Joiners stay only where a script needs them. */
export const cleanText = (raw: string) =>
  raw
    .normalize("NFC")
    .replace(KEYCAP, "")
    .replace(EMOJI, "")
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (ch, at: number, all: string) => {
      if (!ZERO_WIDTH_JOINER.test(ch)) return " ";
      return JOINS_BEFORE.test(all.slice(Math.max(0, at - 2), at)) && JOINS_AFTER.test(all.slice(at + 1, at + 3)) ? ch : "";
    })
    .replace(/\s+/g, " ")
    .trim();

/** Words drawn as shapes from the card's own font files: no system fonts, nothing a person typed reaches a markup parser. Null if a character can't be drawn. */
export async function drawText(text: string, source: Font, size: number, colour: string, options: TextOptions = {}): Promise<Drawn | null> {
  const layout = await layoutText(text, { house: source.file, size, ...options });
  if (!layout) return null;
  const pad = {
    left: Math.ceil(Math.max(0, -layout.ink.left)) + INK_MARGIN,
    top: Math.ceil(Math.max(0, -layout.ink.top)) + INK_MARGIN,
    right: Math.ceil(Math.max(0, layout.ink.right - layout.width)) + INK_MARGIN,
    bottom: Math.ceil(Math.max(0, layout.ink.bottom - layout.height)) + INK_MARGIN,
  };
  // Ink reaching further than the font size past its box is not text we can place.
  if (Object.values(pad).some((p) => p > size)) return null;
  const imageWidth = layout.width + pad.left + pad.right;
  const imageHeight = layout.height + pad.top + pad.bottom;
  const input = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${imageWidth}" height="${imageHeight}"><g fill="${colour}" transform="translate(${pad.left} ${pad.top})">${layout.body}</g></svg>`)).png().toBuffer();
  return { input, width: layout.width, height: layout.height, padLeft: pad.left, padTop: pad.top, padRight: pad.right, padBottom: pad.bottom };
}

/** Text we wrote ourselves: the card's fonts always have it. */
async function drawFixed(text: string, source: Font, size: number, colour: string) {
  const drawn = await drawText(text, source, size, colour);
  if (!drawn) throw new Error("card font is missing a fixed character");
  return drawn;
}

/** One line, made smaller if it would run past `maxWidth`. */
async function drawFitted(text: string, font: Font, size: number, colour: string, maxWidth: number, cjk?: CjkFont) {
  const drawn = await drawText(text, font, size, colour, { cjk });
  if (!drawn || drawn.width <= maxWidth) return drawn;
  return drawText(text, font, Math.floor((size * (maxWidth - TEXT_BLEED)) / (drawn.width - TEXT_BLEED)), colour, { cjk });
}

/** The photo's header, or null if it's too slow to read. */
async function readMetadata(bytes: Uint8Array) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      sharp(bytes, { limitInputPixels: MAX_PHOTO_PIXELS }).metadata(),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), SHARP_SECONDS * 1000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}


/** The photo upright and no bigger than the card needs, or null if it can't be used, so the caller can try the next one. */
export async function fitPhoto(bytes: Uint8Array): Promise<FittedPhoto | null> {
  try {
    const meta = await readMetadata(bytes);
    if (!meta) return null;
    if (!PHOTO_FORMATS.includes(meta.format ?? "")) return null;
    const shorter = Math.min(meta.autoOrient?.width ?? meta.width ?? 0, meta.autoOrient?.height ?? meta.height ?? 0);
    if (shorter < PHOTO_SLOT) return null;
    const data = await sharp(bytes, { limitInputPixels: MAX_PHOTO_PIXELS }).timeout({ seconds: SHARP_SECONDS }).rotate()
      .resize(PHOTO_MAX, PHOTO_MAX, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
    return { data, small: shorter < LAYOUT.story.width };
  } catch {
    return null;
  }
}

const svg = (width: number, height: number, body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`);
const centreLeft = (canvas: number, d: Drawn) => (canvas - inkWidth(d)) / 2;
/** Top for a line whose capitals centre on `middle`. */
const capTop = (middle: number, size: number) => middle - size * CAP_CENTRE;

/** The name: shrink to the minimum, then two centred lines, then cut at 40 characters; null if it can't be drawn at all. */
async function drawName(text: string, spec: { size: number; min: number; tracking: number }, colour: string, width: number, cjk?: CjkFont) {
  const opts = { cjk, tracking: spec.tracking, lineHeight: 1 };
  const full = await drawText(text, FONTS.sansBold, spec.size, colour, opts);
  if (full && inkWidth(full) <= width) return full;
  if (full) {
    for (let size = Math.floor((spec.size * width) / inkWidth(full)); size >= spec.min; size -= 2) {
      const smaller = await drawText(text, FONTS.sansBold, size, colour, opts);
      if (smaller && inkWidth(smaller) <= width) return smaller;
    }
  }
  return drawText(shortenGraphemes(text, NAME_MAX_CHARS), FONTS.sansBold, spec.min, colour, { ...opts, width, maxLines: 2, centre: true });
}

/** One centred line that ends in "…" if it's too long, or null. */
const drawLine = (text: string, font: Font, size: number, colour: string, width: number, cjk?: CjkFont) =>
  drawText(text, font, size, colour, { width, maxLines: 1, cjk, centre: true });

/** The first text that fits on one line within `cap`, whole, or null. */
async function firstThatFits(texts: string[], font: Font, size: number, colour: string, cap: number, cjk?: CjkFont) {
  for (const text of texts) {
    const drawn = await drawText(text, font, size, colour, { cjk });
    if (drawn && inkWidth(drawn) <= cap) return drawn;
  }
  return null;
}

export type Placed = { what: string; drawn: Drawn; left: number; top: number };
export type Shape = { what: string; box: Box; r: number; fill: string };

/**
 * Every text block and filled shape above the photo, placed per the spec. Exported for the overlap test.
 * Dropped fields leave the others where they are.
 */
export async function stackText(format: CardFormat, fields: CardFields, theme: CardTheme = "night", linkOnly = false) {
  const l = LAYOUT[format];
  const t = THEMES[theme];
  const width = l.width - l.margin * 2;
  const { cjk } = fields;
  const texts: Placed[] = [];
  const shapes: Shape[] = [];
  const put = (what: string, drawn: Drawn | null, top: number) => {
    if (drawn) texts.push({ what, drawn, left: centreLeft(l.width, drawn), top });
  };

  const nameSpec = linkOnly ? l.linkName : l.name;
  const ownName = await drawName(fields.name, nameSpec, t.text, width, cjk);
  const name = ownName ?? (await drawName(fields.handle, nameSpec, t.text, width));
  if (!name) throw new Error("the card's name can't be drawn");
  // Marks that hang below the line (a stack of accents) lift the name, so its ink never reaches the line under it.
  put("name", name, nameSpec.bottom - name.height - Math.max(0, name.padBottom - INK_MARGIN));

  if (linkOnly) {
    put("line", await drawLine(LINK_ONLY_LINE, SANS.regular, l.linkLine.size, t.mute, width), l.linkLine.y);
  } else {
    const note = fields.note ? await drawText(shortenGraphemes(fields.note, NOTE_MAX), FONTS.serif, l.note?.size ?? l.details.size, t.accent, { width, maxLines: 1, cjk, centre: true }) : null;
    // What the details line may say, longest first: every genre, then the first two and "+N" (with, then without, the
    // BPM), then just the BPM.
    const genres = fields.genres ?? [];
    const twoPlus = genres.length > 2 ? `${genres[0]}, ${genres[1]} +${genres.length - 2}` : "";
    const short = twoPlus ? [twoPlus, fields.bpm].filter(Boolean).join(" · ") : "";
    const options = fields.details ? [...new Set([fields.details, short, twoPlus, fields.bpm].filter((o): o is string => Boolean(o)))] : [];
    const cap = Math.min(width, l.details.cap);
    if (l.callout) {
      put("callout", fields.callout ? await drawLine(fields.callout, SANS.semibold, l.callout.size, t.text, width, cjk) : null, l.callout.y);
      // Plain text with no genre list (what the receiver wants) may still end in "…".
      const details = (await firstThatFits(options, SANS.regular, l.details.size, t.mute, cap, cjk))
        ?? (!genres.length && fields.details ? await drawLine(fields.details, SANS.regular, l.details.size, t.mute, cap, cjk) : null);
      put("details", details, l.details.y);
      if (l.note) put("note", note, l.note.y);
    } else if (note) {
      // Square: no room for both, so the person's own words take the line (as they win over the brief line today).
      put("note", note, l.details.y);
    } else {
      const lines = options.map((o) => [fields.callout, o].filter(Boolean).join(" · "));
      const drawn = (await firstThatFits(lines, SANS.medium, l.details.size, t.mute, cap, cjk))
        ?? (fields.callout ? await drawLine(fields.callout, SANS.medium, l.details.size, t.mute, cap, cjk) : null);
      put("line", drawn, l.details.y);
    }
    if (fields.closes) {
      const p = l.pill;
      const words = await drawText(`CLOSES ${fields.closes}`.toUpperCase(), FONTS.sansBold, p.size, ON_LIME, { tracking: p.tracking, lineHeight: 1 });
      if (words && inkWidth(words) <= p.w - p.h) {
        shapes.push({ what: "pill", box: p, r: p.r, fill: LIME });
        texts.push({ what: "pill-text", drawn: words, left: p.x + (p.w - inkWidth(words)) / 2, top: capTop(p.y + p.h / 2, p.size) });
      }
    }
  }
  return { texts, shapes, panel: l.panel, nameText: ownName ? fields.name : fields.handle };
}

/** Black on white with a full quiet zone and whole pixels per module (6 or more), centred on a white rounded plate. */
async function drawQrPlate(target: string, plate: number) {
  const modules = QRCode.create(target, { errorCorrectionLevel: "M" }).modules.size;
  const scale = Math.floor(plate / (modules + QR_QUIET_MODULES * 2));
  if (scale < QR_MIN_MODULE) throw new Error("the link is too long for a readable QR");
  const code = await QRCode.toBuffer(target, { errorCorrectionLevel: "M", margin: QR_QUIET_MODULES, scale, type: "png", color: { dark: ON_LIME, light: "#ffffff" } });
  const size = (modules + QR_QUIET_MODULES * 2) * scale;
  const offset = Math.floor((plate - size) / 2);
  return sharp(svg(plate, plate, `<rect width="${plate}" height="${plate}" rx="16" fill="#ffffff"/>`)).composite([{ input: code, left: offset, top: offset }]).png().toBuffer();
}

/** The photo full-bleed (blurred if small), or the plain field with a lime glow and the initials. Then the scrim. */
async function drawBackdrop(format: CardFormat, nameText: string, photo: FittedPhoto | null, t: Theme) {
  const l = LAYOUT[format];
  const layers: OverlayOptions[] = [];
  if (photo) {
    let hero = sharp(photo.data).resize(l.width, l.height, { fit: "cover", position: "centre" });
    if (photo.small) hero = hero.blur(SHARP_BLUR_SMALL);
    layers.push({ input: await hero.png().toBuffer(), left: 0, top: 0 });
  } else {
    layers.push({ input: svg(l.width, l.height, `<defs><radialGradient id="g" cx="${l.width / 2}" cy="${l.glow.cy}" r="${l.glow.r}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${LIME}" stop-opacity="0.22"/><stop offset="1" stop-color="${LIME}" stop-opacity="0"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>`), left: 0, top: 0 });
    const letters = initials(nameText);
    const drawn = letters ? await drawText(letters, FONTS.serif, l.initials.size, t.initials) : null;
    if (drawn && inkWidth(drawn) <= l.width) layers.push(at(drawn, centreLeft(l.width, drawn), l.initials.y));
  }
  const s = l.scrim;
  layers.push({
    input: svg(l.width, s.h, `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgb(${t.scrim})" stop-opacity="0"/><stop offset="0.35" stop-color="rgb(${t.scrim})" stop-opacity="0.55"/><stop offset="0.75" stop-color="rgb(${t.scrim})" stop-opacity="0.92"/><stop offset="1" stop-color="rgb(${t.scrim})" stop-opacity="0.97"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#s)"/>`),
    left: 0, top: s.y,
  });
  return sharp({ create: { width: l.width, height: l.height, channels: 4, background: t.field } }).composite(layers).flatten({ background: t.field }).png().toBuffer();
}

/** Up to two first letters, from words in any script the serif can draw; drawText leaves out what it can't. */
function initials(text: string) {
  const words = text.split(" ").filter(Boolean).slice(0, 2);
  return words.map((w) => Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(w), (s) => s.segment)[0] ?? "").join("").toUpperCase();
}

/** The glass panel: the backdrop under it blurred, the tint, a hairline edge, rounded corners. */
async function drawGlass(backdrop: Buffer, p: Panel, t: Theme) {
  const blurred = await sharp(backdrop).extract({ left: p.x, top: p.y, width: p.w, height: p.h }).blur(GLASS_BLUR).png().toBuffer();
  return sharp(blurred)
    .composite([
      { input: svg(p.w, p.h, `<rect width="${p.w}" height="${p.h}" rx="${p.r}" fill="${t.glass}"/><rect x="1" y="1" width="${p.w - 2}" height="${p.h - 2}" rx="${p.r - 1}" fill="none" stroke="${t.edge}" stroke-width="2"/>`) },
      { input: svg(p.w, p.h, `<rect width="${p.w}" height="${p.h}" rx="${p.r}" fill="#fff"/>`), blend: "dest-in" },
    ])
    .png()
    .toBuffer();
}

/** QR, "Scan to send", the link and the brand, placed inside the panel. */
async function panelLayers(p: Panel, fields: CardFields, t: Theme): Promise<OverlayOptions[]> {
  const qr = await drawQrPlate(fields.target, p.qr.size);
  const textLeft = p.x + p.scan.dx;
  const textWidth = p.w - p.scan.dx - p.qr.dx;
  const scan = await drawFixed("Scan to send", FONTS.sansBold, p.scan.size, t.text);
  const link = await drawFitted(fields.link, FONTS.mono, p.link.size, t.accent, textWidth);
  if (!link) throw new Error("the card's link can't be drawn");
  const brand = await drawFixed("FloorTest", FONTS.sansBold, p.brand.size, t.mute);
  const markTop = p.y + p.brand.dy;
  const mark = await sharp(CREST).resize(p.brand.mark, p.brand.mark, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  return [
    { input: qr, left: p.x + p.qr.dx, top: p.y + p.qr.dy },
    at(scan, textLeft, p.y + p.scan.dy),
    at(link, textLeft, p.y + p.link.dy),
    { input: mark, left: textLeft, top: markTop },
    at(brand, textLeft + p.brand.mark + 14, capTop(markTop + p.brand.mark / 2, p.brand.size)),
  ];
}

/**
 * Draws the card. `photo` comes from fitPhoto; null draws the plain field with initials. A link card (no callout)
 * has the bigger name and one line instead of the callout, details and pill. Nothing is fetched.
 */
export async function renderCard(format: CardFormat, fields: CardFields, photo: FittedPhoto | null, theme: CardTheme = "night", linkOnly = false) {
  const t = THEMES[theme];
  const { texts, shapes, panel, nameText } = await stackText(format, fields, theme, linkOnly);
  // The initials come from the name the card prints: the handle when the name itself can't be drawn.
  const backdrop = await drawBackdrop(format, nameText, photo, t);
  const [glass, inside] = await Promise.all([drawGlass(backdrop, panel, t), panelLayers(panel, fields, t)]);
  const layers: OverlayOptions[] = [
    ...shapes.map((s) => ({ input: svg(s.box.w, s.box.h, `<rect width="${s.box.w}" height="${s.box.h}" rx="${s.r}" fill="${s.fill}"/>`), left: s.box.x, top: s.box.y })),
    ...texts.map((b) => at(b.drawn, b.left, b.top)),
    { input: glass, left: panel.x, top: panel.y },
    ...inside,
  ];
  // Nothing from the photo's file (location, camera) carries over: sharp drops metadata unless asked to keep it.
  return sharp(backdrop).composite(layers).flatten({ background: t.field }).png().toBuffer();
}

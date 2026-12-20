/** One cleaner for text people type, shared by every place that saves it. */

/** The flags of England, Scotland and Wales: a black flag, then hidden tag letters (gbeng, gbsct, gbwls) and an end tag. */
const TAG_FLAG = "\\u{1f3f4}\\u{e0067}\\u{e0062}(?:\\u{e0065}\\u{e006e}\\u{e0067}|\\u{e0073}\\u{e0063}\\u{e0074}|\\u{e0077}\\u{e006c}\\u{e0073})\\u{e007f}";
const HIDDEN = new RegExp(`(${TAG_FLAG})|(?!\\t)[\\u0000-\\u001f\\u007f-\\u009f]|(?![\\u200c-\\u200f\\u061c])\\p{Cf}|\\p{Cs}`, "gu");
const WHOLE_CHARS = new RegExp(`${TAG_FLAG}|.`, "gsu");

/**
 * Without control characters (C0 but tab, DEL, C1), hidden format characters (\p{Cf}: soft hyphen, zero-width space, word
 * joiner, bidi overrides such as U+202A–U+202E and U+2066–U+2069, U+FEFF, loose tag characters) and lone surrogates
 * (\p{Cs}). The zero-width joiner and non-joiner (U+200D, U+200C) stay: emoji sequences and Persian, Arabic and Indic
 * words need them. So do the bidi marks (U+200E, U+200F, U+061C), which mark direction in mixed Arabic or Hebrew and
 * Latin, and the three flags above.
 */
const strip = (text: string) => text.replace(HIDDEN, "$1");

/** Cut to `max` UTF-16 units (what the library's own length limits count), never inside an emoji's pair or a flag. */
export function cutText(text: string, max: number) {
  if (text.length <= max) return text;
  let out = "";
  for (const [ch] of text.matchAll(WHOLE_CHARS)) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out;
}

/** Text saved before it was cleaned, as one line for an email: a break inside a name becomes a space. */
export const oneLine = (text: string) => text.replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, " ");

/**
 * Text from the app as one line of plain text: tabs and line breaks become one space, what `strip` names goes, and it is
 * cut to `max`. Text that shows nothing after cleaning (fillers, joiners alone) comes back empty, so a blank-looking name
 * is refused like an empty one. cleanTitle (in app-project-upload.ts) also removes / and \.
 */
export function cleanText(raw: unknown, max: number) {
  // A break between words stays a space: "Ada\nMensah" is "Ada Mensah".
  const text = strip((typeof raw === "string" ? raw : "").replace(/[\t\r\n\v\f\u0085\u2028\u2029]+/g, " "))
    .replace(/ {2,}/g, " ")
    .trim();
  return visible(text) ? cutText(text, max).trim() : "";
}

/** Characters that draw nothing although they count as letters or symbols (Hangul and braille fillers). */
const FILLERS = /[\u115f\u1160\u3164\uffa0\u2800\u200c-\u200f\u061c\s]/gu;

/** Whether text shows anything: a name of fillers or joiners alone reads as blank, so it counts as empty. */
const visible = (text: string) => /[\p{L}\p{N}\p{S}\p{P}]/u.test(text.replace(FILLERS, ""));

/**
 * A message: as cleanText, but line breaks (CR LF and CR become LF), indentation and repeated spaces stay, for pasted
 * tracklists. The first line keeps its indentation only when more lines follow: in front of one line it's a stray space.
 */
export function cleanLines(raw: unknown, max: number) {
  const text = (typeof raw === "string" ? raw : "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\v\f\u0085\u2028\u2029]/g, " ")
    .split("\n")
    .map((line) => (visible(line = strip(line)) ? line.trimEnd() : ""))
    .join("\n")
    .replace(/^\n+/, "")
    .trimEnd();
  const cut = cutText(text.includes("\n") ? text : text.trimStart(), max).trimEnd();
  return cut.includes("\n") ? cut : cut.trimStart();
}

/** JSON for a row's meta column. Plain text only; a guard behind the cleaners above. */
export const metaJson = (value: unknown) => JSON.stringify(value, (_k, v) => (typeof v === "string" ? v.replace(/\u0000/g, "") : v));

/** A request's field as plain text: a number becomes its digits, anything else that isn't plain text becomes "". */
export const asText = (v: unknown) => (typeof v === "number" ? String(v) : typeof v === "string" && !v.includes("\u0000") ? v : "");

/** A request's field as a number: NaN when it isn't a number or text. */
export const asNumber = (v: unknown) => (typeof v === "number" || typeof v === "string" ? Number(v) : NaN);

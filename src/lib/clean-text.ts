/** One cleaner for text people type, shared by every place that saves it. */

/**
 * Text from the app as plain text: tabs and line breaks become one space, other control characters (C0, DEL, C1)
 * go, every format character but the joiners and the bidi marks (\p{Cf}: soft hyphen, zero-width space, word joiner, bidi overrides such as U+202A–U+202E and
 * U+2066–U+2069, U+FEFF) and lone surrogates (\p{Cs}) removed. Capped at
 * `max` UTF-16 units without cutting inside a pair, so the library's own
 * length limits (which count units) never split an emoji. The zero-width joiner and non-joiner (U+200D, U+200C) stay:
 * emoji sequences and Persian, Arabic and Indic words need them. The bidi marks (U+200E,
 * U+200F, U+061C) stay too: they mark direction in mixed Arabic or Hebrew and Latin. Flags made
 * of tag characters (England, Scotland) lose their tags. Text that shows nothing after cleaning (fillers, joiners
 * alone) comes back empty, so a blank-looking name is refused like an empty one. cleanTitle (in
 * app-project-upload.ts) also removes / and \.
 */
export function cleanText(raw: unknown, max: number) {
  const text = (typeof raw === "string" ? raw : "")
    .replace(/[\t\n\r\u2028\u2029]+/g, " ") // a break between words stays a space: "Ada\nMensah" is "Ada Mensah"
    .replace(/[\u0000-\u001f\u007f-\u009f]|(?![\u200c\u200d\u200e\u200f\u061c])\p{Cf}|\p{Cs}/gu, "")
    .replace(/ {2,}/g, " ")
    .trim();
  if (!visible(text)) return "";
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out.trim();
}

/** Characters that draw nothing although they count as letters or symbols (Hangul and braille fillers). */
const FILLERS = /[\u115f\u1160\u3164\uffa0\u2800\u200c-\u200f\u061c\s]/gu;

/** Whether text shows anything: a name of fillers or joiners alone reads as blank, so it counts as empty. */
const visible = (text: string) => /[\p{L}\p{N}\p{S}\p{P}]/u.test(text.replace(FILLERS, ""));

/** Like cleanText, but keeps line breaks (a message): CR LF and CR become LF, every other control character goes. */
export function cleanLines(raw: unknown, max: number) {
  const text = (typeof raw === "string" ? raw : "").replace(/\r\n?/g, "\n");
  return text
    .split("\n")
    .map((line) => cleanText(line, max))
    .join("\n")
    .trim()
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, "");
}

/** JSON for a row's meta column. Plain text only; a guard behind the cleaners above. */
export const metaJson = (value: unknown) => JSON.stringify(value, (_k, v) => (typeof v === "string" ? v.replace(/\u0000/g, "") : v));

/** A request's field as plain text: a number becomes its digits, anything else that isn't plain text becomes "". */
export const asText = (v: unknown) => (typeof v === "number" ? String(v) : typeof v === "string" && !v.includes("\u0000") ? v : "");

/** A request's field as a number: NaN when it isn't a number or text. */
export const asNumber = (v: unknown) => (typeof v === "number" || typeof v === "string" ? Number(v) : NaN);

/** One cleaner for text people type, shared by every place that saves it. */

/**
 * Text from the app as plain text: control characters (C0, DEL, C1), line and paragraph separators (U+2028/9), every
 * format character but the joiners (\p{Cf}: soft hyphen, zero-width space, word joiner, bidi overrides such as U+202A–U+202E and
 * U+2066–U+2069, U+FEFF) and lone surrogates (\p{Cs}) removed. Capped at `max` UTF-16 units without cutting inside a
 * pair, so the library's own length limits (which count units) never split an emoji. The zero-width joiner and
 * non-joiner (U+200D, U+200C) stay: emoji sequences and Persian, Arabic and Indic words need them. cleanTitle (in
 * app-project-upload.ts) also removes / and \.
 */
export function cleanText(raw: unknown, max: number) {
  const text = (typeof raw === "string" ? raw : "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]|(?![\u200c\u200d])\p{Cf}|\p{Cs}/gu, "").trim();
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out.trim();
}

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

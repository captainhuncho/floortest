/**
 * The one rule for an email address, wherever one is typed or arrives: compatibility forms folded (NFKC, so a
 * full-width "Ａ" or the Kelvin sign is the plain letter), spaces trimmed, then lowercased, and trailing dots dropped
 * ("a@b.com." is the same inbox as "a@b.com", and must match the same throwaway check). Stored emails are written
 * this way, so lookups compare like with like instead of mixing JavaScript and Postgres lowercasing.
 */
export const normalEmail = (s: string) => s.normalize("NFKC").trim().toLowerCase().replace(/\.+$/, "");

const SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL = 200;
/** Longer than any address with the spaces around it: nothing past this is read. */
const MAX_TYPED = 1000;
const EDGES = /^[ \t\r\n]+|[ \t\r\n]+$/g;
/**
 * Control characters, characters that draw nothing (joiners, soft hyphen, direction marks, fillers) and lone surrogates,
 * also as the "\uFFFD" a web form turns one into.
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\uFFFD]/u;
/** Punctuation that means something in an email header or a list of addresses. */
const HEADER_MARKS = /[<>()[\],;:"\\]/;
const plain = (s: string) => !UNSEEN.test(s) && !HEADER_MARKS.test(s);

/**
 * An address about to be saved or written to for the first time, normalised, or null when it isn't a plain one. What was
 * typed is checked before anything is trimmed or folded (only spaces and line ends around it are dropped), then the
 * folded result again, because folding can turn a look-alike into a plain "<" or ",".
 */
export function newEmail(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > MAX_TYPED) return null;
  const typed = raw.replace(EDGES, "");
  if (!plain(typed)) return null;
  const email = normalEmail(typed);
  return email.length <= MAX_EMAIL && SHAPE.test(email) && plain(email) ? email : null;
}

/**
 * An address used to find something that already exists (an account, a code, a block), normalised, or null when it isn't
 * one. Looser than newEmail on purpose: whatever was saved before newEmail existed must still be found. A null character
 * can't be in a saved address and the database refuses it, so it answers like any other invalid address.
 */
export function knownEmail(raw: unknown): string | null {
  const email = normalEmail(typeof raw === "string" ? raw : "").slice(0, MAX_EMAIL);
  return SHAPE.test(email) && !email.includes("\u0000") ? email : null;
}

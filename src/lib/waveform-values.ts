/** The most values a stored waveform may have: the same limit the upload and analysis routes accept. */
const MAX_VALUES = 400;
/** Longer stored text is never parsed: 400 full-length numbers come to about 8 KB. */
const MAX_TEXT = 16 * 1024;

/**
 * A track's stored waveform (`peaks`), checked again before it's sent: a sender's browser made it. 1 to 400 finite
 * numbers, each held between 0 and 1 and rounded to two decimals; null for anything else. Never throws, so a damaged
 * value can't stop a track from playing.
 */
export function waveformValues(stored: string | null | undefined): number[] | null {
  if (!stored || stored.length > MAX_TEXT) return null;
  let values: unknown;
  try {
    values = JSON.parse(stored);
  } catch {
    return null;
  }
  if (!Array.isArray(values) || values.length < 1 || values.length > MAX_VALUES) return null;
  if (!values.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  return (values as number[]).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100);
}

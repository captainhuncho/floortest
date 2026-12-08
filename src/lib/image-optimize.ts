import "server-only";
import sharp from "sharp";

/**
 * Covers, folder covers, profile pictures and sender track art keep the quality the person uploaded (owner, 8 Dec,
 * board #425): stored once at up to 4000px on the longest side, at high quality, and served as stored with ?size=original.
 */
export const STORED_SIDE = 4000;
export const STORED_QUALITY = 92;

/**
 * Every uploaded image is re-encoded before it's stored: turned upright (phone EXIF), shrunk to fit `maxSide`
 * (never enlarged), saved as WebP, and stripped of metadata (including any GPS location; sharp drops it unless
 * withMetadata is asked for, and it never is here).
 */
export async function optimizeImage(input: Uint8Array, maxSide: number, { timeoutSeconds, quality = 82 }: { timeoutSeconds?: number; quality?: number } = {}) {
  const img = sharp(input, { failOn: "error", limitInputPixels: 50_000_000 });
  // Optional cap on processing time, so one hostile image can't hold a function busy (sharp stops and throws).
  if (timeoutSeconds) img.timeout({ seconds: timeoutSeconds });
  const bytes = await img
    .rotate()
    .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
    .webp({ quality, effort: 4 })
    .toBuffer();
  return new Uint8Array(bytes);
}

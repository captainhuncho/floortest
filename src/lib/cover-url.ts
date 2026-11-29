import "server-only";
import crypto from "node:crypto";

/**
 * The public address of a link's cover photo. `?v=` only busts caches when the photo changes: it is a short hash of
 * the stored key, so the page never shows the key itself (older keys carry the account's internal id). The cover
 * route finds the photo by link name in the database and never reads `v` (board #219).
 */
export function coverUrl(handle: string, key: string | null | undefined): string | null {
  if (!key) return null;
  const v = crypto.createHash("sha256").update(key).digest("base64url").slice(0, 12);
  return `/api/cover/${encodeURIComponent(handle)}?v=${v}`;
}

/** A new cover's storage key: random only, nothing about the account in it. */
export const newCoverKey = () => `covers/${crypto.randomBytes(12).toString("hex")}.webp`;

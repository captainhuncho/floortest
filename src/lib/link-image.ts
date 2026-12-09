import "server-only";
import { audit } from "./audit";
import { readFormUpTo } from "./bounded-form";
import { newCoverKey } from "./cover-url";
import { q } from "./db";
import { discardFiles } from "./deletion";
import { recordDigest } from "./file-digests";
import { reserveFile, settleFile } from "./file-reservations";
import { optimizeImage, STORED_QUALITY, STORED_SIDE } from "./image-optimize";
import { imageKind, IMAGE_TYPES } from "./images";
import { storage } from "./storage";

/**
 * The photo on a person's link (the cover; owner, 29 Nov: the profile image is the cover). One place for the website's
 * Settings upload and the app's, so the rules can't drift: the form is read with a hard cap while it streams, the type
 * comes from the file's bytes, the image is re-encoded (upright, metadata and GPS stripped, WebP) with a time limit, the
 * file is written down before it's stored, and the old one goes through the deletion queue.
 */
/** 4 MB (8 MB until 8 Dec): the host refuses request bodies over about 4.5 MB. Stored at up to 4000px, high quality (board #425). */
export const LINK_IMAGE_MAX = 4_000_000;
const TIMEOUT_SECONDS = 10;
const TOO_BIG = "Images must be under 4 MB.";

export type LinkImageResult = { ok: true; key: string } | { error: string; status: 400 | 413 | 415 };

export async function saveLinkImage(userId: number, req: Request): Promise<LinkImageResult> {
  const form = await readFormUpTo(req, LINK_IMAGE_MAX + 64 * 1024);
  if (form === "too-large") return { error: TOO_BIG, status: 413 };
  const file = form?.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose an image.", status: 400 };
  if (file.size > LINK_IMAGE_MAX) return { error: TOO_BIG, status: 413 };
  const buf = new Uint8Array(await file.arrayBuffer());
  if (!imageKind(buf)) return { error: "Use a JPG, PNG or WebP image.", status: 415 };
  const opt = await optimizeImage(buf, STORED_SIDE, { timeoutSeconds: TIMEOUT_SECONDS, quality: STORED_QUALITY }).catch(() => null);
  if (!opt) return { error: "We couldn't read that image. Try another JPG, PNG or WebP.", status: 415 };
  const key = newCoverKey();
  // Written down first, so a crash before the database points to it can't leave a file nobody knows about.
  await reserveFile(key, "cover");
  await (await storage()).put(key, opt, IMAGE_TYPES.webp);
  await recordDigest(key, opt);
  const prev = await swapCoverKey(userId, key);
  await settleFile(key);
  await discardFiles([prev], "cover replaced");
  await audit(userId, "cover_updated");
  return { ok: true, key };
}

export async function removeLinkImage(userId: number) {
  const prev = await swapCoverKey(userId, null);
  await discardFiles([prev], "cover removed");
  await audit(userId, "cover_removed");
}

/**
 * Sets the cover key and returns the one it replaced, read in the same statement under a row lock. Two uploads at once
 * queue on the lock, so each discards exactly the key it replaced and no file is left with nothing pointing to it.
 */
async function swapCoverKey(userId: number, key: string | null) {
  const r = await q.get<{ prev: string | null }>(
    "WITH old AS (SELECT cover_key FROM users WHERE id = ? FOR UPDATE) UPDATE users u SET cover_key = ? FROM old WHERE u.id = ? RETURNING old.cover_key AS prev",
    userId,
    key,
    userId,
  );
  return r?.prev ?? null;
}

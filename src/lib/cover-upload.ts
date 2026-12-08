import crypto from "node:crypto";
import { audit } from "./audit";
import { readFormUpTo } from "./bounded-form";
import { q, type Collection } from "./db";
import { discardFiles, drainNow } from "./deletion";
import { recordDigest } from "./file-digests";
import { reserveFile, settleFile, type FileKind } from "./file-reservations";
import { setArt, type ArtKind } from "./folder-art";
import { optimizeImage, STORED_QUALITY, STORED_SIDE } from "./image-optimize";
import { imageKind, IMAGE_TYPES } from "./images";
import { storage } from "./storage";

/**
 * Cover art for callouts (collections) and projects (library folders): one set of steps for the website and the app.
 * JPG, PNG or WebP up to 4 MB, checked by its bytes, read with a hard cap, re-encoded once to WebP without metadata at
 * up to 4000px and high quality (board #425), its fingerprint recorded. Callers check the person and the desk first.
 * The cap was 8 MB until 8 Dec; the host refuses request bodies over about 4.5 MB, so 4 MB is what really fits.
 */
export const COVER_MAX = 4_000_000;
const TOO_BIG = "Images must be under 4 MB.";
/** Each upload decodes up to 4 MB: at most this many a minute per person. */
export const COVER_UPLOADS_PER_MINUTE = 30;

export type CoverRefusal = { error: string; status: number };

/** The multipart `file` as stored-ready WebP bytes, or the refusal to show. */
export async function readCover(req: Request): Promise<Uint8Array | CoverRefusal> {
  // The form is read with a hard cap, so a body bigger than an image can't be buffered first.
  const form = await readFormUpTo(req, COVER_MAX + 64 * 1024);
  if (form === "too-large") return { error: TOO_BIG, status: 413 };
  const file = form?.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose an image.", status: 400 };
  if (file.size > COVER_MAX) return { error: TOO_BIG, status: 413 };
  const buf = new Uint8Array(await file.arrayBuffer());
  if (!imageKind(buf)) return { error: "Use a JPG, PNG or WebP image.", status: 415 };
  const opt = await optimizeImage(buf, STORED_SIDE, { quality: STORED_QUALITY }).catch(() => null);
  if (!opt) return { error: "We couldn't read that image. Try another JPG, PNG or WebP.", status: 415 };
  return opt;
}

/** Stores the file before anything points to it, so a crash in between can't leave a file nobody knows about. */
async function putFile(key: string, kind: FileKind, opt: Uint8Array) {
  const store = await storage();
  await reserveFile(key, kind);
  await store.put(key, opt, IMAGE_TYPES.webp);
  await recordDigest(key, opt);
}

const suffix = () => crypto.randomBytes(6).toString("hex");

type CollectionArt = Pick<Collection, "id" | "name" | "art_key">;

/** Sets a callout's cover (the caller has checked it is on the person's desk). Returns the new key. */
export async function storeCollectionArt(c: CollectionArt, actorId: number, opt: Uint8Array): Promise<string> {
  const key = `collection-art/${c.id}-${suffix()}.webp`;
  await putFile(key, "collection_art", opt);
  await q.run("UPDATE collections SET art_key = ? WHERE id = ?", key, c.id);
  await settleFile(key);
  await discardFiles([c.art_key], "collection artwork replaced");
  await audit(actorId, "collection_updated", `${c.name}: artwork`);
  return key;
}

/** Back to no cover. */
export async function clearCollectionArt(c: CollectionArt, actorId: number) {
  await q.run("UPDATE collections SET art_key = NULL WHERE id = ?", c.id);
  await discardFiles([c.art_key], "collection artwork removed");
  await audit(actorId, "collection_updated", `${c.name}: artwork removed`);
}

/** Sets a project's or folder's cover, only on its own desk. The new key; null when the row is gone. */
export async function storeFolderArt(kind: ArtKind, id: number, deskId: number, opt: Uint8Array): Promise<string | null> {
  const key = `folder-art/${kind[0]}${id}-${suffix()}.webp`;
  await putFile(key, "folder_art", opt);
  const old = await setArt(kind, id, deskId, key);
  // Deleted in between: the new file stays reserved and the nightly check removes it.
  if (old === undefined) return null;
  await settleFile(key);
  // The replaced cover was queued in the same transaction (trigger, migration 0157): delete it now.
  if (old) await drainNow();
  return key;
}

/** Back to the plain tile. False when the row is gone. */
export async function clearFolderArt(kind: ArtKind, id: number, deskId: number): Promise<boolean> {
  const old = await setArt(kind, id, deskId, null);
  if (old === undefined) return false;
  if (old) await drainNow();
  return true;
}

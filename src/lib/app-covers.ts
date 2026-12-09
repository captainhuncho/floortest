import "server-only";
import { createHash } from "node:crypto";
import { MAX_COVERS, pickCovers } from "./covers";
import { asPerson, q } from "./db";
import { IMAGE_TYPES } from "./images";

/**
 * Collection covers for the app: the same pick as the website's (src/lib/covers.ts: the collection's own artwork, then
 * its newest tracks with artwork, at most four), as links to the app's own image routes. The storage key never leaves
 * the server: `v` is a short hash of it, so the phone's cache refreshes when the artwork changes.
 */
export const artVersion = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 12);

/** Only keys the art routes will serve (JPG, PNG, WebP), so no cover link always answers "Not found". */
const servable = (key: string) => Object.hasOwn(IMAGE_TYPES, key.split(".").pop() ?? "");

/** The app link to a callout's own cover, as the lists give it. */
/** The app link to a callout's own cover, as the lists give it. */
export const appCollectionArt = (id: number, key: string) => `/api/v1/collections/${id}/art?v=${artVersion(key)}`;
const trackLink = (id: number, key: string) => `/api/v1/tracks/${id}/art?v=${artVersion(key)}`;

type Desk = { id: number; actor_id: number };

/** Every collection's covers on this desk, by collection id, in two queries for the whole desk, read as the person. */
export async function appCollectionCovers(desk: Desk): Promise<Map<number, string[]>> {
  const [own, tracks] = await asPerson(desk.actor_id, () =>
    Promise.all([
      q.all<{ id: number; art_key: string }>("SELECT id, art_key FROM collections WHERE user_id = ? AND art_key IS NOT NULL", desk.id),
      q.all<{ collection_id: number; id: number; art_key: string }>(
        `SELECT collection_id, id, art_key FROM (
           SELECT t.collection_id, t.id, t.art_key, ROW_NUMBER() OVER (PARTITION BY t.collection_id ORDER BY t.created_at DESC, t.id DESC) AS n
           FROM tracks t WHERE t.user_id = ? AND t.collection_id IS NOT NULL AND t.deleted_at IS NULL AND t.art_key IS NOT NULL
         ) x WHERE n <= ${MAX_COVERS} ORDER BY collection_id, n`,
        desk.id,
      ),
    ]),
  );
  const fromTracks = new Map<number, string[]>();
  for (const t of tracks.filter((r) => servable(r.art_key))) {
    const id = Number(t.collection_id);
    fromTracks.set(id, [...(fromTracks.get(id) ?? []), trackLink(Number(t.id), t.art_key)]);
  }
  const fromOwn = new Map(own.filter((c) => servable(c.art_key)).map((c) => [Number(c.id), appCollectionArt(Number(c.id), c.art_key)]));
  const ids = new Set([...fromOwn.keys(), ...fromTracks.keys()]);
  return new Map([...ids].map((id) => [id, pickCovers(fromOwn.get(id) ?? null, fromTracks.get(id) ?? [])]));
}

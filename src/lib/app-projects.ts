import "server-only";
import { createHash } from "node:crypto";
import { asPerson, q, type User } from "./db";
import { IMAGE_TYPES } from "./images";
import { listDeskFolders } from "./desk-folders";
import { libraryLimit, libraryUsed, listFolders, listLibrary } from "./library";

/**
 * Projects for the app, read only: the desk's own tracks and the projects they're filed in, the same rows as the
 * website's Projects page (src/lib/library.ts), read as the person. Named fields only: no storage keys, sizes, file
 * types or waveforms. A project's cover is a link to the app's own image route; `v` is a short hash of the key, so the
 * phone's cache refreshes when the cover changes and the key never leaves the server.
 */
type Desk = Pick<User, "id" | "actor_id" | "plan">;

/** The app link to a project's cover, as the list gives it. */
export const appProjectArt = (id: number, key: string) => `/api/v1/projects/${id}/art?v=${artVersion(key)}`;

export const artVersion = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 12);
/** Only keys the art route will serve (JPG, PNG, WebP), so no cover link always answers "Not found". */
export const servableArt = (key: string) => Object.hasOwn(IMAGE_TYPES, key.split(".").pop() ?? "");

export type AppProject = { id: number; name: string; tracks: number; duration: number; createdAt: number; art: string | null; /** The project folder it is filed in; null when in none. */ folderId: number | null };
/** A folder of projects. `art` stays null until the app has a folder cover route (board #321). */
export type AppProjectFolder = { id: number; name: string; count: number; createdAt: number; art: null };
export type AppProjectTrack = { id: number; title: string; artist: string; genre: string; duration: number | null; createdAt: number };

export async function appProjects(desk: Desk) {
  const [folders, groups, covers, loose, used, limit] = await Promise.all([
    listFolders(desk),
    listDeskFolders(desk, "project"),
    // The cover keys themselves (listFolders gives the website's URL), only to hash them.
    asPerson(desk.actor_id, () => q.all<{ id: number; art_key: string }>("SELECT id, art_key FROM library_folders WHERE user_id = ? AND art_key IS NOT NULL", desk.id)),
    listLibrary(desk, null),
    libraryUsed(desk),
    libraryLimit(desk.plan),
  ]);
  const keys = new Map(covers.map((c) => [Number(c.id), c.art_key]));
  const projects: AppProject[] = folders.map((f) => {
    const raw = keys.get(f.id);
    const key = raw && servableArt(raw) ? raw : null;
    return { id: f.id, name: f.name, tracks: f.count, duration: f.duration, createdAt: f.created_at, art: key ? appProjectArt(f.id, key) : null, folderId: f.desk_folder_id };
  });
  const projectFolders: AppProjectFolder[] = groups.map((g) => ({ id: g.id, name: g.name, count: g.count, createdAt: g.created_at, art: null }));
  return { projects, folders: projectFolders, loose: loose.length, used, limit };
}

/** One project's tracks (or, with null, those in no project), newest first. */
export async function appProjectTracks(desk: Desk, folder: number | null): Promise<AppProjectTrack[]> {
  return (await listLibrary(desk, folder)).map((t) => ({ id: t.id, title: t.title, artist: t.artist, genre: t.genre, duration: t.duration, createdAt: t.created_at }));
}

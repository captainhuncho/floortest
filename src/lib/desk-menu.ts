import "server-only";
import { cache } from "react";
import { collectionArtUrl, trackArtUrl } from "./covers";
import { asPerson, q, type User } from "./db";
import { folderArtUrl } from "./folder-art";

/** How many callouts and how many projects the menu lists, newest first. */
export const MENU_SIZE = 5;

export type MenuItem = { id: number; name: string; href: string; cover: string | null; fresh: number };
export type MenuGroups = { callouts: MenuItem[]; projects: MenuItem[] };

/** New: waiting and not heard yet, the same rule the phone app uses (a track stops being new once it has been played). */
const IS_NEW = "deleted_at IS NULL AND decision IS NULL AND played_at IS NULL";

/** New tracks by callout. Tracks sent to the link with no callout are not counted here; they wait in the Queue. */
export const newByCallout = cache(async (deskId: number): Promise<Map<number, number>> => {
  const rows = await q.all<{ id: number; n: number }>(
    `SELECT collection_id AS id, COUNT(*) AS n FROM tracks WHERE user_id = ? AND collection_id IS NOT NULL AND ${IS_NEW} GROUP BY collection_id`,
    deskId,
  );
  return new Map(rows.map((r) => [Number(r.id), Number(r.n)]));
});

const thumb = (url: string) => `${url}&size=thumb`;

type Row = { kind: "callout" | "project"; id: number; name: string; art_key: string | null; track_id: number | null; track_art: string | null; fresh: number };

const calloutCover = (r: Row) => (r.art_key ? thumb(collectionArtUrl(Number(r.id), r.art_key)) : r.track_art ? thumb(trackArtUrl(Number(r.track_id), r.track_art)) : null);

/**
 * The menu's two groups: the newest callouts and projects on this desk, each with a cover (a callout's own artwork, else
 * its newest track's, as on Collections) and its new tracks. The menu is on every page, so this is one query, run as the
 * signed-in person, and the layout doesn't wait for it. If it fails the menu still opens, without its groups.
 */
export async function menuGroups(desk: Pick<User, "id" | "actor_id">): Promise<MenuGroups> {
  try {
    const rows = await asPerson(desk.actor_id, () =>
      q.all<Row>(
        `SELECT 'callout' AS kind, c.id, c.name, c.created_at, c.art_key, a.id AS track_id, a.art_key AS track_art,
                (SELECT COUNT(*) FROM tracks WHERE collection_id = c.id AND user_id = c.user_id AND ${IS_NEW}) AS fresh
         FROM (SELECT id, user_id, name, created_at, art_key FROM collections WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?) c
         LEFT JOIN LATERAL (
           SELECT t.id, t.art_key FROM tracks t
           WHERE t.collection_id = c.id AND t.user_id = c.user_id AND t.deleted_at IS NULL AND t.art_key IS NOT NULL
           ORDER BY t.created_at DESC, t.id DESC LIMIT 1
         ) a ON true
         UNION ALL
         SELECT 'project', p.id, p.name, p.created_at, p.art_key, NULL, NULL, 0
         FROM (SELECT id, name, created_at, art_key FROM library_folders WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?) p
         ORDER BY kind, created_at DESC, id DESC`,
        desk.id,
        MENU_SIZE,
        desk.id,
        MENU_SIZE,
      ),
    );
    const item = (r: Row, page: string, cover: string | null): MenuItem => ({ id: Number(r.id), name: r.name, href: `/dashboard/${page}/${r.id}`, cover, fresh: Number(r.fresh) });
    return {
      callouts: rows.filter((r) => r.kind === "callout").map((r) => item(r, "collections", calloutCover(r))),
      projects: rows.filter((r) => r.kind === "project").map((r) => item(r, "projects", r.art_key ? thumb(folderArtUrl("project", Number(r.id), r.art_key)) : null)),
    };
  } catch (e) {
    console.error("[menu] groups read failed", e);
    return { callouts: [], projects: [] };
  }
}

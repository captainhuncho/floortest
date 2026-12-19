import "server-only";
import { cache } from "react";
import { calloutCovers } from "./covers";
import { q, type User } from "./db";
import { collectionsForView } from "./desk";
import { listFolders } from "./library";

/** How many callouts and how many projects the menu lists, newest first. */
export const MENU_SIZE = 5;

export type MenuItem = { id: number; name: string; href: string; cover: string | null; fresh: number };
export type MenuGroups = { callouts: MenuItem[]; projects: MenuItem[] };

/**
 * New tracks by callout: waiting and not heard yet, the same rule the phone app uses (a track stops being new once it
 * has been played). Tracks sent to the link with no callout are not counted here; they wait in the Queue.
 */
export const newByCallout = cache(async (deskId: number): Promise<Map<number, number>> => {
  const rows = await q.all<{ id: number; n: number }>(
    `SELECT collection_id AS id, COUNT(*) AS n FROM tracks
     WHERE user_id = ? AND collection_id IS NOT NULL AND deleted_at IS NULL AND decision IS NULL AND played_at IS NULL
     GROUP BY collection_id`,
    deskId,
  );
  return new Map(rows.map((r) => [Number(r.id), Number(r.n)]));
});

const thumb = (url: string | undefined | null) => (url ? `${url}&size=thumb` : null);

export const newest = <T extends { id: number; created_at: number }>(list: T[], size = MENU_SIZE): T[] =>
  [...list].sort((a, b) => Number(b.created_at) - Number(a.created_at) || Number(b.id) - Number(a.id)).slice(0, size);

/**
 * The menu's two groups: the newest callouts and projects on this desk, each with a cover. Made from the reads the
 * Collections page already uses, as the signed-in person. If one fails the menu still opens, without its groups.
 */
export async function menuGroups(desk: Pick<User, "id" | "actor_id">): Promise<MenuGroups> {
  try {
    const [callouts, projects, covers, fresh] = await Promise.all([collectionsForView(desk.id), listFolders(desk), calloutCovers(desk, MENU_SIZE), newByCallout(desk.id)]);
    return {
      callouts: newest(callouts).map((c) => ({ id: Number(c.id), name: c.name, href: `/dashboard/collections/${c.id}`, cover: thumb(covers.get(Number(c.id))?.[0]), fresh: fresh.get(Number(c.id)) ?? 0 })),
      projects: newest(projects).map((p) => ({ id: p.id, name: p.name, href: `/dashboard/projects/${p.id}`, cover: thumb(p.art), fresh: 0 })),
    };
  } catch (e) {
    console.error("[menu] groups read failed", e);
    return { callouts: [], projects: [] };
  }
}

import { appUserAgreed } from "@/lib/app-auth";
import { appCollectionCovers } from "@/lib/app-covers";
import { json, unauthorized } from "@/lib/api-v1";
import { collectionsFor, isClosed } from "@/lib/desk";

export const runtime = "nodejs";

/**
 * Your collections (callouts), with how many tracks each holds, still waiting, and kept, and up to four `covers`
 * (links to the app's image routes, as the website's tiles pick them).
 */
export async function GET(req: Request) {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const [rows, covers] = await Promise.all([collectionsFor(u.id), appCollectionCovers(u)]);
  return json({
    collections: rows.map((c) => ({
      id: c.id, name: c.name, active: c.id === u.active_collection_id, closed: isClosed(c), closesAt: c.closes_at,
      tracks: Number(c.count), waiting: Number(c.needs_review), kept: Number(c.kept),
      covers: covers.get(Number(c.id)) ?? [],
    })),
  });
}

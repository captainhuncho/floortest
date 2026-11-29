import { createHash } from "node:crypto";
import { appUserAgreed } from "@/lib/app-auth";
import { json, unauthorized } from "@/lib/api-v1";
import { asPerson, q } from "@/lib/db";

export const runtime = "nodejs";

/**
 * The track's artwork in the app, or null. The storage key never leaves the server: `v` is a short hash of it, so the
 * phone's cache refreshes when the artwork changes.
 */
const artUrl = (id: number, key: string | null) =>
  key ? `/api/v1/tracks/${id}/art?v=${createHash("sha256").update(key).digest("hex").slice(0, 12)}` : null;

/** Tracks waiting for a decision, oldest first (the Review Queue). Audio plays from /api/v1/tracks/:id/audio, artwork from `art`. */
export async function GET(req: Request) {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  // Read as the person (migration 0097), as the website's Review Queue is: the database checks whose desk it is too.
  const rows = await asPerson(u.actor_id, () => q.all<{ id: number; title: string; artist: string; genre: string; bpm: number | null; duration: number | null; sets_ok: number; created_at: number; sender: string; collection: string | null; art_key: string | null }>(
    `SELECT t.id, t.title, t.artist, t.genre, t.bpm, t.duration, t.sets_ok, t.created_at, s.name AS sender, c.name AS collection, t.art_key
     FROM tracks t JOIN senders s ON s.id = t.sender_id LEFT JOIN collections c ON c.id = t.collection_id
     WHERE t.user_id = ? AND t.deleted_at IS NULL AND t.decision IS NULL AND t.file_key IS NOT NULL
     ORDER BY t.created_at LIMIT 200`,
    u.id,
  ));
  return json({
    tracks: rows.map(({ art_key, ...r }) => ({ ...r, setsOk: !!r.sets_ok, sets_ok: undefined, audio: `/api/v1/tracks/${r.id}/audio`, art: artUrl(r.id, art_key) })),
  });
}

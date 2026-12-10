import { appDesk } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { asPerson, now, q } from "@/lib/db";
import { isClosed } from "@/lib/desk";
import { allow } from "@/lib/ratelimit";
import { homeStats } from "@/lib/stats";

export const runtime = "nodejs";

const DAY_MS = 86_400_000;
/** As the website's Floor: a track still waiting after 7 days is past the mark (the north star). */
const STALE_DAYS = 7;
/** Reads per person per hour: the Floor reloads on open and pull to refresh, never in a loop. */
const READS_PER_HOUR = 600;

/**
 * The Floor's home numbers for the app, the same as the website's Floor (src/app/dashboard/floor/page.tsx): what's
 * waiting, how many are past 7 days, this week's kept and received, whether the desk is new, and the open callout.
 * Counts only. Read as the person, so the database checks whose desk it is too.
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_floor", `${u.id}:${u.actor_id}`, READS_PER_HOUR, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  const t = now();
  const [stats, staleRow, keptRow, active] = await asPerson(u.actor_id, () =>
    Promise.all([
      // The account's stored time zone; the app never sends one.
      homeStats(u.id, u.tz || "UTC"),
      q.get<{ n: number }>("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND deleted_at IS NULL AND decision IS NULL AND created_at < ?", u.id, t - STALE_DAYS * DAY_MS),
      // Kept across the desk's callouts, as the website sums them.
      q.get<{ n: number }>("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND deleted_at IS NULL AND decision = 'kept' AND collection_id IS NOT NULL", u.id),
      u.active_collection_id
        ? q.get<{ id: number; name: string; closes_at: number | null; full_at: number | null }>(
            "SELECT id, name, closes_at, full_at FROM collections WHERE id = ? AND user_id = ?",
            u.active_collection_id,
            u.id,
          )
        : Promise.resolve(undefined),
    ]),
  );
  const kept = Number(keptRow?.n ?? 0);
  return json({
    waiting: stats.waiting,
    stale: Number(staleRow?.n ?? 0),
    keptWeek: stats.keptWeek,
    receivedWeek: stats.receivedWeek,
    // A desk that has never had a track, as the website decides it: sharing the link is the first job.
    fresh: !stats.waiting && !kept && stats.receivedWeek + stats.receivedPrev === 0 && !stats.listenedSample,
    activeCollection: active ? { id: Number(active.id), name: active.name, closed: isClosed(active, t) } : null,
  });
}

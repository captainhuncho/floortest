import { appDesk, rateKey } from "@/lib/app-desk";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { audit, trackLabel } from "@/lib/audit";
import { q } from "@/lib/db";
import { ownedTrack } from "@/lib/desk";
import { prefsForView } from "@/lib/notify";
import { canMarkPlayedOut, closePlayedOutPrompt, markableOnPrepare, playedOutPicks, playedOutPrompt } from "@/lib/played-out-prompt";
import { allow } from "@/lib/ratelimit";
import { markPlayedOut } from "@/lib/review";
import { trackUse } from "@/lib/usage";

export const runtime = "nodejs";

const HOUR = 3_600_000;
const MAX_BATCH = 50;
const NOT_AVAILABLE = "Played out isn't available on this account.";

type Sender = { key: number; name: string | null };

/**
 * Who each listed track came from, for the app's "we'll tell {name}" line. Only what the screen shows: a number that
 * groups tracks by sender within this answer (1, 2, 3 in order of first appearance, never a stored id) and the sender's
 * name. Never an email, handle or note. A copy added from Projects has no outside sender, so it gets none and isn't
 * counted. The join is scoped to the desk's own sender rows.
 */
async function sendersFor(deskId: number, ids: number[]) {
  const bySender = new Map<number, Sender>();
  const byTrack = new Map<number, Sender | null>();
  if (!ids.length) return { byTrack, count: 0 };
  const rows = await q.all<{ id: number; sid: number; name: string | null; p: number | null }>(
    `SELECT t.id, t.sender_id AS sid, s.name, t.project_track_id AS p FROM tracks t
     JOIN senders s ON s.id = t.sender_id AND s.user_id = t.user_id
     WHERE t.user_id = ? AND t.id IN (${ids.map(() => "?").join(",")})`,
    deskId, ...ids,
  );
  const found = new Map(rows.map((r) => [r.id, r]));
  for (const id of ids) {
    const r = found.get(id);
    if (!r || r.p != null) {
      byTrack.set(id, null);
      continue;
    }
    let s = bySender.get(r.sid);
    if (!s) {
      s = { key: bySender.size + 1, name: r.name?.trim() || null };
      bySender.set(r.sid, s);
    }
    byTrack.set(id, s);
  }
  return { byTrack, count: bySender.size };
}

/**
 * "What did you play?" for the app, the website's pick page: kept tracks from the last 14 days not yet played out
 * ({ id, title, artist, bpm, sender }), the titles held back because their sender asked for evaluation only, how many
 * senders marking them all would tell (`senders`), and whether this week's Monday question is still open ("None this
 * weekend" can close it).
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_played_out_list", rateKey(u), 120, HOUR))) return fail("Too many requests. Try again shortly.", 429);
  if (!canMarkPlayedOut(u)) return fail(NOT_AVAILABLE, 403);
  const picks = await playedOutPicks(u);
  if (!picks) return fail(NOT_AVAILABLE, 403);
  const prompt = await playedOutPrompt({ ...u, tz: (await prefsForView(u.id)).tz });
  const { byTrack, count } = await sendersFor(u.id, picks.tracks.map((t) => t.id));
  const tracks = picks.tracks.map((t) => ({ ...t, sender: byTrack.get(t.id) ?? null }));
  return json({ from: picks.from, to: picks.to, tracks, heldBack: picks.heldBack, senders: count, promptOpen: !!prompt });
}

/** 1 to 50 plain positive whole numbers, nothing else, de-duplicated; anything else refuses the whole call. */
function trackIds(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_BATCH) return null;
  if (!raw.every((x) => typeof x === "number" && Number.isSafeInteger(x) && x > 0)) return null;
  return [...new Set(raw as number[])];
}

type Failed = { id: number; reason: "not_found" | "evaluation_only" };

/**
 * Marks several tracks played out at once, with one optional place ({ trackIds: number[], note?: string }), as the
 * website's pick page does (playedOutBatch from "pick"): owner and A&R / Admin on a desk with the tool, only tracks on
 * this desk's current list, one email per track to that track's own sender, and this week's Monday question closes.
 * Answers { done, failed }: a track already played out counts as done and tells no one twice; anything not on the list
 * is "not_found", so the answer never says whose a track is.
 */
export async function POST(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_played_out_batch", rateKey(u), 30, HOUR))) return fail("Too many changes. Try again shortly.", 429);
  if (!canMarkPlayedOut(u)) return fail(NOT_AVAILABLE, 403);
  const input = await body(req);
  const ids = trackIds(input.trackIds);
  if (!ids) return fail("Send 1 to 50 track ids.", 400);
  if (input.note !== undefined && typeof input.note !== "string") return fail("The place must be text.", 400);
  const note = typeof input.note === "string" ? input.note : "";

  const prompt = await playedOutPrompt({ ...u, tz: (await prefsForView(u.id)).tz });
  const picks = await playedOutPicks(u);
  if (!picks) return fail(NOT_AVAILABLE, 403);
  const listed = new Set(picks.tracks.map((t) => t.id));
  const done: number[] = [];
  const failed: Failed[] = [];
  let marked = 0;
  for (const id of ids) {
    // Every id takes the same lookup first, so a missing track and another desk's answer alike.
    const t = await ownedTrack(u, id);
    if (!t) failed.push({ id, reason: "not_found" });
    else if (t.played_out_at) done.push(id);
    else if (t.decision === "kept" && !t.sets_ok) failed.push({ id, reason: "evaluation_only" });
    else if (!listed.has(id) || !markableOnPrepare(t)) failed.push({ id, reason: "not_found" });
    else {
      // The email depends on the conditional update inside markPlayedOut: a second tap finds it marked and sends nothing.
      if (await markPlayedOut(u, t, note)) {
        await audit(u.id, "played_out", trackLabel(t), t.id);
        marked++;
      }
      done.push(id);
    }
  }
  if (prompt) await closePlayedOutPrompt(u.id, prompt.key);
  if (marked) await trackUse(u.id, "played_out");
  return json({ done, failed });
}

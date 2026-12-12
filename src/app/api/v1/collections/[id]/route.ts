import { loadRows } from "@/app/dashboard/rows";
import { appDesk, rateKey } from "@/lib/app-desk";
import { fail, json, readJsonObject, unauthorized, V1_MAX_BODY } from "@/lib/api-v1";
import { waitingOn } from "@/lib/app-replies";
import { calloutAbilities, calloutView, CALLOUT_WRITES_PER_MINUTE, CALLOUTS_DENIED, tooManyCalloutChanges } from "@/lib/app-callouts";
import { saveCalloutSettings } from "@/lib/callout-save";
import { asPerson, q } from "@/lib/db";
import { collectionsFor } from "@/lib/desk";
import { allow } from "@/lib/ratelimit";
import { teamMarks, teamSize } from "@/lib/team";
import { noteCounts } from "@/lib/team-notes";

export const runtime = "nodejs";

/**
 * One of your collections and its tracks, newest first, and `notes`: how many team notes the callout has
 * (/api/v1/collections/:id/notes). Audio plays from /api/v1/tracks/:id/audio. `team` says whether
 * the desk has a team (the website's Review Together gate); each track then carries `shortlistedBy` (a display name, or
 * "Former teammate", else null), `comments` (the team comment count) and `replyWaiting` (a reply on it waits for
 * approval: any for an approver, the person's own otherwise; `replied_at` marks one sent). On a desk without a team:
 * false, null, 0 and false.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/collections/[id]">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const id = Number((await ctx.params).id) || 0;
  // Both reads run under the per-person rules (B8) as well as the desk filter.
  const c = await asPerson(u.actor_id, () => q.get<{ id: number; name: string }>("SELECT id, name FROM collections WHERE id = ? AND user_id = ?", id, u.id));
  if (!c) return fail("Not found", 404);
  const rows = await loadRows(u.id, { collectionId: c.id, actor: u.actor_id });
  const team = (await teamSize(u.id)) > 0;
  // Ids come from the desk-scoped track query above, never from the request.
  const marks = team ? await asPerson(u.actor_id, () => teamMarks(rows.map((r) => r.id))) : undefined;
  const waiting = team ? await waitingOn(u, rows.map((r) => r.id)) : new Set<number>();
  const notes = (await noteCounts(u, "callout", [c.id])).get(c.id) ?? 0;
  return json({
    collection: c,
    team,
    notes,
    tracks: rows.map((r) => ({
      ...r,
      audio: `/api/v1/tracks/${r.id}/audio`,
      shortlistedBy: marks?.shortlistedBy.get(r.id) ?? null,
      comments: marks?.comments.get(r.id) ?? 0,
      replyWaiting: waiting.has(r.id),
    })),
  });
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const INT4_MAX = 2 ** 31 - 1;
const words = (v: unknown) => (typeof v === "string" ? v : "");
/** Every key the settings form saves. All must be present (null clears one), so a partial body can't wipe the rest. */
const KEYS = ["name", "closesOn", "tzOffsetMinutes", "stopAt", "wanted", "bpmMin", "bpmMax", "vibe", "genres", "sharePrivately"] as const;
/** A callout id: plain digits within the database's integer range, else none (the same 404 as a missing one). */
const calloutId = (raw: string) => {
  if (!/^\d{1,10}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= INT4_MAX ? n : null;
};

/**
 * PATCH the settings of one of your callouts, as the website's settings form saves them: the whole form each time.
 * Every key must be present (400 otherwise); null clears that setting, and a blank name keeps the old one. Keys read: name, closesOn, tzOffsetMinutes,
 * stopAt, wanted, bpmMin, bpmMax, vibe, genres, sharePrivately. Out-of-range values are dropped, as on the website.
 */
export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/collections/[id]">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await calloutAbilities(u)).canCreate) return fail(CALLOUTS_DENIED, 403);
  if (!(await allow("app_callout_write", rateKey(u), CALLOUT_WRITES_PER_MINUTE, 60_000))) return tooManyCalloutChanges();
  const b = await readJsonObject(req, V1_MAX_BODY);
  if (b === "too big") return fail("That's too much to send.", 413);
  if (!b || KEYS.some((k) => !(k in b))) return fail("Check the callout's settings.", 400);
  const closesOn = b.closesOn ?? null;
  if (closesOn !== null && (typeof closesOn !== "string" || !DATE.test(closesOn) || Number.isNaN(Date.parse(`${closesOn}T00:00:00Z`)))) {
    return fail("Use a date like 2026-12-31.", 400);
  }
  const id = calloutId((await ctx.params).id);
  if (id === null) return fail("Callout not found.", 404);
  const saved = await saveCalloutSettings(u, id, {
    name: words(b.name),
    closesOn: closesOn ?? "",
    tzOffsetMinutes: typeof b.tzOffsetMinutes === "number" ? b.tzOffsetMinutes : 0,
    stopAt: typeof b.stopAt === "number" ? b.stopAt : null,
    wanted: words(b.wanted),
    bpmMin: typeof b.bpmMin === "number" ? b.bpmMin : null,
    bpmMax: typeof b.bpmMax === "number" ? b.bpmMax : null,
    vibe: words(b.vibe),
    genres: b.genres,
    sharePrivately: b.sharePrivately === true,
  });
  const row = saved ? (await collectionsFor(u.id)).find((c) => Number(c.id) === id) : undefined;
  // Not this desk's, missing, or deleted by a teammate a moment ago: the same answer.
  if (!row) return fail("Callout not found.", 404);
  return json({ collection: calloutView(u, row, []) });
}

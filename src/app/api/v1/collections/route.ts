import { appDesk } from "@/lib/app-desk";
import { appCollectionCovers } from "@/lib/app-covers";
import { fail, json, readJsonObject, unauthorized, V1_MAX_BODY } from "@/lib/api-v1";
import { calloutAbilities, calloutView, CALLOUT_WRITES_PER_MINUTE, CALLOUTS_DENIED, tooManyCalloutChanges } from "@/lib/app-callouts";
import { createCallout } from "@/lib/callout-save";
import { collectionsFor } from "@/lib/desk";
import { DEFAULT_GENRES, MAX_COLLECTION_GENRES, MAX_GENRE_LENGTH } from "@/lib/plans";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * Your collections (callouts), with how many tracks each holds, still waiting, and kept, up to four `covers` (links
 * to the app's image routes, as the website's tiles pick them) and each one's settings. Top level: what this person
 * may change (canCreate, canStopAt, canShare) and the genres the website suggests.
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const [rows, covers, can] = await Promise.all([collectionsFor(u.id), appCollectionCovers(u), calloutAbilities(u)]);
  return json({
    collections: rows.map((c) => calloutView(u, c, covers.get(Number(c.id)) ?? [])),
    ...can,
    genres: { suggested: DEFAULT_GENRES, max: MAX_COLLECTION_GENRES, maxLength: MAX_GENRE_LENGTH },
  });
}

/** POST { name, receiving? }: makes a callout, as the website's New callout does. Only those two keys are read. */
export async function POST(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await calloutAbilities(u)).canCreate) return fail(CALLOUTS_DENIED, 403);
  if (!(await allow("app_callout_write", `${u.id}:${u.actor_id}`, CALLOUT_WRITES_PER_MINUTE, 60_000))) return tooManyCalloutChanges();
  const b = await readJsonObject(req, V1_MAX_BODY);
  if (b === "too big") return fail("That's too much to send.", 413);
  const made = b && typeof b.name === "string" ? await createCallout(u, b.name, b.receiving === true) : null;
  if (!made) return fail("Name the callout.", 400);
  const row = (await collectionsFor(u.id)).find((c) => Number(c.id) === made.id);
  // Deleted by a teammate between the save and this read: it was made, but there's nothing left to show.
  if (!row) return fail("Callout not found.", 404);
  return json({ collection: calloutView({ active_collection_id: made.routed ? made.id : u.active_collection_id }, row, []) }, 201);
}

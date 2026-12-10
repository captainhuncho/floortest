import { crateExtras } from "@/app/dashboard/prepare/KeptCards";
import { loadRows } from "@/app/dashboard/rows";
import { appDesk } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { quarantined } from "@/lib/file-digests";
import { IMAGE_TYPES, type ImageKind } from "@/lib/images";
import { canMarkPlayedOut } from "@/lib/played-out-prompt";
import { allow } from "@/lib/ratelimit";
import { storage } from "@/lib/storage";

export const runtime = "nodejs";

/** The play link life (PLAY_LINK_SECONDS in src/lib/file-access.ts), as the v1 audio route: access that ends, ends within minutes. */
const ART_LINK_SECONDS = 300;

/**
 * Prepare for set: every kept track still in your set, most recently kept first, with what the website's Prepare page
 * shows beside each (Played out, evaluation only, whether Reply is offered), the crate cover as up to four 5-minute
 * signed image links, and what this person may do here. The app saves the tracks for offline play.
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_prepare", `${u.id}:${u.actor_id}`, 600, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  const rows = await loadRows(u.id, { inSet: true, actor: u.actor_id });
  const { status, senders, arts: covers } = await crateExtras(u.id, rows);
  // The website's cover links carry the storage key as ?v=<key>; the phone gets signed links to those same files.
  const artKeys = covers.map((src) => new URL(src, "http://local").searchParams.get("v")).filter((k): k is string => !!k);
  const store = await storage();
  const arts: string[] = [];
  for (const key of artKeys) {
    // Artwork that failed its fingerprint check is held back, as on /api/collection-art.
    if (await quarantined(key)) continue;
    const contentType = IMAGE_TYPES[key.split(".").pop() as ImageKind] ?? "application/octet-stream";
    const url = await store.signedGetUrl(key, { contentType, expiresIn: ART_LINK_SECONDS });
    if (url) arts.push(url);
  }
  return json({
    tracks: rows.map((r) => ({
      ...r,
      audio: `/api/v1/tracks/${r.id}/audio`,
      playedOut: !!status[r.id]?.at,
      playedOutNote: status[r.id]?.note ?? "",
      setsOk: !!status[r.id]?.setsOk,
      canReply: r.id in senders,
    })),
    arts,
    canMark: canMarkPlayedOut(u),
    // As the website's Prepare page decides to show Start a new batch.
    canClear: u.role !== "member",
  });
}

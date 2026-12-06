import "server-only";

/** What the app's callout routes share: who may change callouts, one callout as the app sees it, and the error words. */
import { canRunCallouts } from "@/lib/account-members";
import { fail } from "@/lib/api-v1";
import { canCapCallouts, isClosed, type CollectionSummary } from "@/lib/desk";
import type { User } from "@/lib/db";
import { switchOn } from "@/lib/switches";

/** The website's own words for someone who may not run callouts. */
export const CALLOUTS_DENIED = "Making and editing callouts is for people the owner or an A&R / Admin has let run them.";
/** Creates and settings saves per person per minute. The website has no limit; the app's API does. */
export const CALLOUT_WRITES_PER_MINUTE = 30;
const RETRY_SECONDS = 60;

export const tooManyCalloutChanges = () => {
  const r = fail("Too many changes. Try again shortly.", 429, { retryAfter: RETRY_SECONDS });
  r.headers.set("Retry-After", String(RETRY_SECONDS));
  return r;
};

/** May this person make and edit callouts, set a track cap (plan), and share privately (the sharing switch)? */
export async function calloutAbilities(u: Pick<User, "id" | "role" | "actor_id" | "plan">) {
  const [canCreate, canShare] = await Promise.all([canRunCallouts(u), switchOn("sharing")]);
  return { canCreate, canStopAt: canCapCallouts(u.plan), canShare };
}

const genreList = (raw: string | null | undefined): string[] => {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((g): g is string => typeof g === "string") : [];
  } catch {
    return [];
  }
};

/** One callout for the app: the list's fields plus its settings, named one by one. */
export function calloutView(u: Pick<User, "active_collection_id">, c: CollectionSummary, covers: string[]) {
  return {
    id: c.id,
    name: c.name,
    active: c.id === u.active_collection_id,
    closed: isClosed(c),
    closesAt: c.closes_at,
    tracks: Number(c.count),
    waiting: Number(c.needs_review),
    kept: Number(c.kept),
    covers,
    stopAt: c.max_tracks ?? null,
    wanted: c.brief_wanted ?? "",
    bpmMin: c.bpm_min ?? null,
    bpmMax: c.bpm_max ?? null,
    vibe: c.brief_note ?? "",
    genres: genreList(c.genres),
    sharePrivately: !!c.allow_sharing,
  };
}

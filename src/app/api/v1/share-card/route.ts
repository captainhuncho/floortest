import { fail, unauthorized } from "@/lib/api-v1";
import { appDesk } from "@/lib/app-desk";
import { cardFields, linkCardFields } from "@/lib/callout-card/fields";
import { photoFrom } from "@/lib/callout-card/photo";
import { renderCard, type CardFields, type CardFormat, type CardTheme, type FittedPhoto } from "@/lib/callout-card/render";
import { asPerson, q, type User } from "@/lib/db";
import { calloutBlock, capacity } from "@/lib/desk";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

const FORMATS: readonly string[] = ["story", "square"];
const KINDS: readonly string[] = ["link", "callout"];
const THEMES: readonly string[] = ["night", "day"];
const CARDS_PER_MINUTE = 20;
const MINUTE = 60_000;
/** kind, format, theme and id fit in well under this; anything longer is refused before it's read. */
const MAX_QUERY_CHARS = 200;
const notFound = () => fail("Not found", 404);

const COLLECTION_FIELDS = "id, name, art_key, closes_at, full_at, bpm_min, bpm_max, brief_wanted, brief_note, genres";
type CardCollection = {
  id: number; name: string; art_key: string | null; closes_at: number | null; full_at: number | null;
  bpm_min: number | null; bpm_max: number | null; brief_wanted: string | null; brief_note: string | null; genres: string;
};

/**
 * The share image for the app (board #346): the person's own link card, or their own open callout's card.
 * GET ?kind=link|callout&format=story|square&theme=night|day[&id=<collection id>]; theme defaults to night. A PNG, never stored. The website's
 * /api/callout-card/[id] stays cookie-only.
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "admin");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!u.email_verified_at) return fail("Confirm your email first.", 403);
  const url = new URL(req.url);
  if (url.search.length > MAX_QUERY_CHARS) return fail("Too long", 414);
  const kind = url.searchParams.get("kind") ?? "";
  const format = url.searchParams.get("format") ?? "";
  if (!KINDS.includes(kind)) return fail("Unknown kind", 400);
  if (!FORMATS.includes(format)) return fail("Unknown format", 400);
  const theme = url.searchParams.get("theme") ?? "night";
  if (!THEMES.includes(theme)) return fail("Unknown theme", 400);
  if (!(await allow("app-share-card", `${u.id}:${u.actor_id}`, CARDS_PER_MINUTE, MINUTE))) {
    const slow = fail("Too many tries. Try again shortly.", 429, { retryAfter: 60 });
    slow.headers.set("Retry-After", "60");
    return slow;
  }

  const made = kind === "link" ? await linkCard(u) : await calloutCard(u, url.searchParams.get("id") ?? "");
  if (made instanceof Response) return made;
  let png: Buffer;
  try {
    png = await renderCard(format as CardFormat, made.fields, made.photo, theme as CardTheme, kind === "link");
  } catch (error) {
    console.error("app share card render failed", error);
    return fail("Couldn't make the card", 500);
  }
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/** A link that isn't taking tracks (not open yet, or on a break) gets no card: 409 with the same reason words as a callout. */
async function linkCard(u: User): Promise<{ fields: CardFields; photo: FittedPhoto | null } | Response> {
  const block = calloutBlock(u, undefined, false);
  if (block) return fail("Your link is closed for tracks.", 409, { reason: block });
  return { fields: linkCardFields(u), photo: await photoFrom(u.cover_key) };
}

async function calloutCard(u: User, raw: string): Promise<{ fields: CardFields; photo: FittedPhoto | null } | Response> {
  if (!/^\d{1,15}$/.test(raw)) return notFound();
  const collection = await asPerson(u.actor_id, () =>
    q.get<CardCollection>(`SELECT ${COLLECTION_FIELDS} FROM collections WHERE id = ? AND user_id = ?`, Number(raw), u.id));
  if (!collection) return notFound();
  // Only the active callout: the card's link and QR open /<handle>, which shows that one (owner, "Active one only", 6 Dec).
  if (u.active_collection_id !== collection.id) return fail("This callout isn't open.", 409, { reason: "unavailable" });
  const block = calloutBlock(u, collection, (await capacity(u)).full);
  if (block) return fail("This callout isn't open.", 409, { reason: block });
  return { fields: cardFields(u, collection), photo: (await photoFrom(collection.art_key)) ?? (await photoFrom(u.cover_key)) };
}

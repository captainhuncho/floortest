import { appDesk } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { allow } from "@/lib/ratelimit";
import { searchDesk } from "@/lib/search";

export const runtime = "nodejs";

/** The same cap as searchDesk: longer is refused here rather than cut, so the app never shows results for words it didn't search. */
const MAX_QUERY = 100;
/** The website's top-bar limit, shared with it: one budget per person across the site and the app. */
const SEARCH_LIMIT = 30;
const SEARCH_WINDOW_MS = 10_000;

/**
 * The app's search (owner, 6 Dec: "let's fix the search option on the app"): the desk's own tracks and contacts, by the
 * website's searchDesk (up to 6 tracks then 4 contacts, typo-tolerant, 2 s timeout, read as the person). Only kind,
 * id, title and detail leave the server.
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const query = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (query.length > MAX_QUERY) return fail("Search is too long.", 400);
  if (!query) return json({ query: "", results: [] });
  if (!(await allow("quick_search", `${u.id}:${u.actor_id}`, SEARCH_LIMIT, SEARCH_WINDOW_MS))) {
    const slow = fail("Too many searches. Try again shortly.", 429, { retryAfter: SEARCH_WINDOW_MS / 1000 });
    slow.headers.set("Retry-After", String(SEARCH_WINDOW_MS / 1000));
    return slow;
  }
  try {
    const hits = await searchDesk(u, query);
    return json({ query: query.toLowerCase(), results: hits.map(({ kind, id, title, detail }) => ({ kind, id, title, detail })) });
  } catch (e) {
    // The search words stay out of the log.
    console.error("[search] app search failed", u.actor_id, e instanceof Error ? e.message : "unknown error");
    return fail("Search is busy. Try again.", 503);
  }
}

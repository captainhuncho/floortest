import { appDesk, rateKey } from "@/lib/app-desk";
import { allow } from "@/lib/ratelimit";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { FIELDS, ms, only, PEOPLE_MAX_OFFSET, PEOPLE_PAGE, pickKey, pickOffset, pickSearch, READS_PER_MINUTE, SHOW_KEYS } from "@/lib/app-contacts";
import { contactRows } from "@/lib/contacts-list";

export const runtime = "nodejs";

/**
 * The app's Contacts list (board #560): { readout, people, more }, 100 a page.
 * GET ?show=everyone|verified|messages|blocked&offset= lists without a search. A search is POST { show?, q?, offset? };
 * a GET that carries q is a 400. The website's own query (contacts-list.ts), read as the signed-in person on the desk
 * appDesk checked. The email is in each row for its ··· menu; everyone on the desk may see it (owner, 17 Nov).
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  return list(req, sp.has("q") ? "Search with POST." : { show: sp.get("show"), q: null, offset: sp.get("offset") });
}

export async function POST(req: Request) {
  const b = await body(req);
  const text = (v: unknown) => (v === undefined || v === null ? null : typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);
  const show = text(b.show), q = text(b.q), offset = text(b.offset);
  return list(req, show === undefined || q === undefined || offset === undefined ? "Check the search." : { show, q, offset });
}

type Input = { show: string | null; q: string | null; offset: string | null };

/** Signed-in first, so a signed-out caller gets the same 401 as every v1 route; then a bad input (a message) is a 400. */
async function list(req: Request, input: Input | string) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (typeof input === "string") return fail(input, 400);
  const { show: rawShow, q: rawQ, offset: rawOffset } = input;
  if (!(await allow("app_contacts_read", rateKey(u), READS_PER_MINUTE, 60_000))) return fail("Too many requests. Try again shortly.", 429);
  const show = pickKey(SHOW_KEYS, rawShow, "everyone");
  if (show instanceof Response) return show;
  const offset = pickOffset(rawOffset, PEOPLE_MAX_OFFSET);
  if (offset instanceof Response) return offset;
  const rows = await contactRows(u, { show, search: pickSearch(rawQ), limit: PEOPLE_PAGE, offset });
  const total = Number(rows[0]?.total_people ?? 0);
  return json(only(FIELDS.list, {
    readout: only(FIELDS.readout, { tracks: Number(rows[0]?.total_sent ?? 0), people: total, keptOrReplied: Number(rows[0]?.total_engaged ?? 0) }),
    people: rows.map((r) => only(FIELDS.person, {
      id: r.id,
      name: r.name,
      email: r.email,
      verified: r.verified_at !== null,
      blocked: r.blocked_at !== null,
      tracks: Number(r.sent),
      lastSentAt: ms(r.last_at),
    })),
    more: offset + rows.length < total,
  }));
}

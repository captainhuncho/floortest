import { appDesk, rateKey } from "@/lib/app-desk";
import { allow } from "@/lib/ratelimit";
import { fail, json, readJsonObject, unauthorized, V1_MAX_BODY } from "@/lib/api-v1";
import { FIELDS, ms, only, PEOPLE_MAX_OFFSET, PEOPLE_PAGE, pickKey, pickOffset, pickSearch, READS_PER_MINUTE, SHOW_KEYS } from "@/lib/app-contacts";
import { contactRows } from "@/lib/contacts-list";

export const runtime = "nodejs";

/**
 * The app's Contacts list (board #560): { readout, people, more }, 100 a page.
 * GET ?show=everyone|verified|messages|blocked&offset= lists without a search. A search is POST { show?, q?, offset? };
 * a GET that carries q is a 400. The website's own query (contacts-list.ts), read as the signed-in person on the desk
 * appDesk checked. The email is in each row for its ··· menu; everyone on the desk may see it (owner, 17 Nov).
 * The desk's own entry comes with an empty email for a Member (sender-email.ts).
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  return list(req, async () => (sp.has("q") ? "Search with POST." : { show: sp.get("show"), q: null, offset: sp.get("offset") }));
}

export async function POST(req: Request) {
  return list(req, async () => {
    const b = await readJsonObject(req, V1_MAX_BODY);
    if (b === null || b === "too big") return BAD_SEARCH;
    const str = (v: unknown) => (v === undefined || v === null ? null : typeof v === "string" ? v : undefined);
    const show = str(b.show), q = str(b.q);
    const offset = b.offset === undefined || b.offset === null ? null : typeof b.offset === "number" ? String(b.offset) : undefined;
    return show === undefined || q === undefined || offset === undefined ? BAD_SEARCH : { show, q, offset };
  });
}

const BAD_SEARCH = "Check the search.";
type Input = { show: string | null; q: string | null; offset: string | null };

/** Signed in first (the same 401 as every v1 route, and nothing read before it); then the input, where a message is a 400. */
async function list(req: Request, read: () => Promise<Input | string>) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const input = await read();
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

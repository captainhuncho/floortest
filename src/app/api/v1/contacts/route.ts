import { appDesk, rateKey } from "@/lib/app-desk";
import { allow } from "@/lib/ratelimit";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { FIELDS, ms, only, PEOPLE_MAX_OFFSET, PEOPLE_PAGE, pickKey, pickOffset, pickSearch, READS_PER_MINUTE, SHOW_KEYS } from "@/lib/app-contacts";
import { contactRows } from "@/lib/contacts-list";

export const runtime = "nodejs";

/**
 * The app's Contacts list (board #560): ?show=everyone|verified|messages|blocked&q=&offset= → { readout, people, more }.
 * The website's own query (contacts-list.ts), read as the signed-in person on the desk appDesk checked. The email is in
 * each row for its ··· menu; everyone on the desk may see it (owner, 17 Nov).
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_contacts_read", rateKey(u), READS_PER_MINUTE, 60_000))) return fail("Too many requests. Try again shortly.", 429);
  const sp = new URL(req.url).searchParams;
  const show = pickKey(SHOW_KEYS, sp.get("show"), "everyone");
  if (show instanceof Response) return show;
  const offset = pickOffset(sp.get("offset"), PEOPLE_MAX_OFFSET);
  if (offset instanceof Response) return offset;
  const rows = await contactRows(u, { show, search: pickSearch(sp.get("q")), limit: PEOPLE_PAGE, offset });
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

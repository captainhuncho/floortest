import { appDesk, rateKey } from "@/lib/app-desk";
import { allow } from "@/lib/ratelimit";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { FIELDS, FROM_KEYS, ms, only, pickKey, preview, READS_PER_MINUTE } from "@/lib/app-contacts";
import { contactMessages } from "@/lib/contacts-list";

export const runtime = "nodejs";

/**
 * The app's Messages view (board #560): ?from=all|them|you → { messages }, newest first, the latest 200, each text cut
 * to 280 characters for the list. Plain text: the app shows it as text and never loads anything from it.
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_contacts_read", rateKey(u), READS_PER_MINUTE, 60_000))) return fail("Too many requests. Try again shortly.", 429);
  const from = pickKey(FROM_KEYS, new URL(req.url).searchParams.get("from"), "all");
  if (from instanceof Response) return from;
  const rows = await contactMessages(u, from);
  return json(only(FIELDS.messages, {
    messages: rows.map((m) => only(FIELDS.message, {
      id: m.id,
      contactId: m.sender_id,
      name: m.name,
      text: preview(m.text),
      at: ms(m.at),
      mine: m.kind === "reply",
      track: m.track_id ? only(FIELDS.messageTrack, { id: m.track_id, title: m.title }) : null,
    })),
  }));
}

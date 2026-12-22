import { appDesk, rateKey } from "@/lib/app-desk";
import { allow } from "@/lib/ratelimit";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { canBlock, CONTACT_TRACK_MAX_OFFSET, CONTACT_TRACK_PAGE, FIELDS, ms, only, pickId, pickOffset, READS_PER_MINUTE } from "@/lib/app-contacts";
import { contactHistory } from "@/lib/contact";
import { ownedSender } from "@/lib/desk";
import { senderEmailFor } from "@/lib/sender-email";

export const runtime = "nodejs";

const LINE_KIND = { message: "them", reply: "you", note: "note" } as const;

/**
 * One contact (board #560): ?tracksOffset= → { contact, readout, conversation, olderMessages, tracks, moreTracks, canBlock }.
 * ?conversationTrack= narrows the tracks and the conversation to one submission of theirs.
 * Another desk's contact and an id that doesn't exist get the same 404. No report notes, addresses or devices.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/contacts/[id]">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_contacts_read", rateKey(u), READS_PER_MINUTE, 60_000))) return fail("Too many requests. Try again shortly.", 429);
  const id = pickId((await ctx.params).id);
  const s = id ? await ownedSender(u, id) : undefined;
  if (!s) return fail("Not found", 404);
  const params = new URL(req.url).searchParams;
  const raw = params.get("conversationTrack");
  const trackId = raw === null ? undefined : pickId(raw);
  if (trackId === 0) return fail("Not found", 404);
  const offset = pickOffset(params.get("tracksOffset"), CONTACT_TRACK_MAX_OFFSET);
  if (offset instanceof Response) return offset;
  const h = await contactHistory(u.actor_id, u.id, s.id, offset + CONTACT_TRACK_PAGE + 1, trackId);
  if (trackId && (!h.tracks.length || offset)) return fail("Not found", 404);
  const page = h.tracks.slice(offset, offset + CONTACT_TRACK_PAGE);
  return json(only(FIELDS.contactPage, {
    contact: only(FIELDS.contact, {
      id: s.id,
      name: s.name,
      email: await senderEmailFor(u, s.id),
      verified: s.verified_at !== null,
      blocked: s.blocked_at !== null,
      blockedAt: ms(s.blocked_at),
      since: ms(s.created_at),
      firstSent: h.firstSent ?? null,
      lastSent: h.lastSent ?? null,
    }),
    readout: only(FIELDS.contactReadout, { sent: h.sent, kept: h.kept, downloaded: h.downloaded }),
    conversation: h.thread.map((m) => only(FIELDS.line, {
      id: m.id, kind: LINE_KIND[m.kind], text: m.text, at: m.at,
      track: m.kind !== "note" && m.trackId != null && m.track != null
        ? only(FIELDS.messageTrack, { id: m.trackId, title: m.track })
        : null,
    })),
    olderMessages: h.olderMessages,
    tracks: page.map((t) => only(FIELDS.contactTrack, {
      id: t.id,
      title: t.title,
      callout: t.collection_name,
      sentAt: ms(t.created_at),
      listened: t.played_at !== null,
      decision: t.decision ?? "review",
      deleted: t.deleted_at !== null,
    })),
    moreTracks: h.tracks.length > offset + CONTACT_TRACK_PAGE,
    canBlock: canBlock(u),
  }));
}

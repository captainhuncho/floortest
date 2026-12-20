import { appDesk, rateKey } from "@/lib/app-desk";
import { fail, json, unauthorized } from "@/lib/api-v1";
import { allow } from "@/lib/ratelimit";
import { READS_PER_MINUTE, ACTIVITY_MAX_OFFSET, ACTIVITY_PAGE, FIELDS, ms, only, pickKey, pickOffset, VIEW_KEYS } from "@/lib/app-contacts";
import { deskEvents, EVENT_LABELS, pickView } from "@/lib/activity-log";
import { AUDIT_LABELS, recentAudit } from "@/lib/audit";

export const runtime = "nodejs";

/** Account-log entries whose detail is only a sender's display name: safe to show a teammate. */
const SENDER_NAME_DETAIL = new Set(["blocked", "unblocked", "noted", "replied", "reply_held", "reply_limited"]);

/** Who a reply went to, by display name. A sender with no name, or whose name is an address, isn't named. */
const repliedTo = (name: string) => (name.trim() && !/\S@\S+\.\S/.test(name) ? name : null);

/**
 * The app's Activity log (board #560): ?view=mine|all|decisions|sent|arrivals&offset= → { entries, more, teammate }.
 * "mine" is the website's account log through recentAudit, whose own teammate filter keeps the holder's sign-ins and
 * settings from teammates; the other views are the desk's events, never notes. People are named by display name only.
 */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow("app_contacts_read", rateKey(u), READS_PER_MINUTE, 60_000))) return fail("Too many requests. Try again shortly.", 429);
  const sp = new URL(req.url).searchParams;
  const key = pickKey(VIEW_KEYS, sp.get("view"), "mine");
  if (key instanceof Response) return key;
  const offset = pickOffset(sp.get("offset"), ACTIVITY_MAX_OFFSET);
  if (offset instanceof Response) return offset;
  const teammate = u.actor_id !== u.id;
  // The viewer's own entries read "You" (spec v2 §4); no actor id goes out. A null actor is the account itself: "You"
  // to the holder, the account's name to a teammate.
  const by = (actorId: number | null, name: string | null) =>
    only(FIELDS.who, (actorId ?? u.id) === u.actor_id ? { kind: "you", name: "You" } : { kind: "teammate", name: name ?? u.name });
  const view = pickView(key);
  const entries =
    view[0] === "you"
      ? (await recentAudit(u.id, ACTIVITY_PAGE + 1, { teammate, offset })).map((r) => only(FIELDS.entry, {
          what: AUDIT_LABELS[r.action] ?? r.action,
          // A teammate sees an account-level entry's detail only when it names a track or a sender; the rest (team,
          // settings) can carry addresses and handles, so it shows as the action alone.
          title: r.detail && (!teammate || r.track_id || SENDER_NAME_DETAIL.has(r.action)) ? r.detail : null,
          trackId: r.detail ? r.track_id : null,
          contactId: null,
          who: by(r.actor_id, r.actor_name),
          at: ms(r.created_at),
          deleted: false,
        }))
      : (await deskEvents(u.id, view[2], { limit: ACTIVITY_PAGE + 1, offset })).map((e) => only(FIELDS.entry, {
          what: EVENT_LABELS[e.type],
          // Blocking names the sender by display name, never the email (Design, 13 Dec).
          title:
            e.type === "blocked" || e.type === "unblocked"
              ? e.sender_name
              : e.type === "reply"
                ? repliedTo(e.sender_name)
                : e.track_title && e.type !== "note"
                  ? e.track_title
                  : null,
          trackId: e.track_title ? e.track_id : null,
          contactId: e.type === "blocked" || e.type === "unblocked" ? e.sender_id : null,
          who:
            e.type === "submitted"
              ? only(FIELDS.who, { kind: "sender", name: e.sender_name })
              : e.type === "expired"
                ? only(FIELDS.who, { kind: "auto", name: "Automatic" })
                : by(e.actor_id ?? null, e.actor_name),
          at: ms(e.created_at),
          deleted: Boolean(e.track_deleted),
        }));
  return json(only(FIELDS.activity, { entries: entries.slice(0, ACTIVITY_PAGE), more: entries.length > ACTIVITY_PAGE, teammate }));
}

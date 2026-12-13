import { appDesk, rateKey } from "@/lib/app-desk";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { NOTE_MAX, pickId } from "@/lib/app-contacts";
import { audit } from "@/lib/audit";
import { asPerson, logEvent } from "@/lib/db";
import { ownedSender } from "@/lib/desk";
import { claimOnce } from "@/lib/once";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** The same note from the same person to the same contact inside this window is one note (a double tap). */
const NOTE_REPEAT_MS = 10 * 60_000;

/**
 * Add a note to a contact's page, with no track (board #560): { body } → { status }. As the website's addNote: the
 * desk's shared note, written as the person, plain text up to NOTE_MAX characters.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/contacts/[id]/notes">) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  const id = pickId((await ctx.params).id);
  const s = id ? await ownedSender(u, id) : undefined;
  if (!s) return fail("Not found", 404);
  const raw = (await body(req)).body;
  const text = (typeof raw === "string" ? raw : "").trim().slice(0, NOTE_MAX);
  if (!text) return fail("Write a note first.", 400);
  // Only a real note spends the hourly allowance.
  if (!(await allow("app_note", rateKey(u), 60, 3_600_000))) return fail("Too many notes. Try again later.", 429);
  if (!(await claimOnce("app_note", [u.id, u.actor_id, s.id, text], NOTE_REPEAT_MS))) return json({ status: "repeat" });
  await asPerson(u.actor_id, () => logEvent({ user_id: u.id, actor_id: u.actor_id, sender_id: s.id, track_id: null, type: "note", detail: text }));
  await audit(u.id, "noted", s.name);
  return json({ status: "saved" });
}

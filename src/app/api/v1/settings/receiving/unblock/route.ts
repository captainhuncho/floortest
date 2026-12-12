import { body, fail, json } from "@/lib/api-v1";
import { CHECK_SETTINGS, deskSettingsUser } from "@/lib/app-settings";
import { audit } from "@/lib/audit";
import { ownedSender } from "@/lib/desk";
import { setBlocked } from "@/lib/review";

export const runtime = "nodejs";

/**
 * POST { senderId }: unblock one of the person's own senders (board #212). Blocking stays in review, where the sender is
 * in view. Someone else's sender, or one that doesn't exist, gets the same 404.
 */
export async function POST(req: Request) {
  const u = await deskSettingsUser(req, "app_settings_receiving", 60);
  if (u instanceof Response) return u;
  const id = (await body(req)).senderId;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return fail(CHECK_SETTINGS, 400);
  const s = await ownedSender(u, id);
  if (!s) return fail("Not found.", 404);
  if (s.blocked_at !== null) {
    await setBlocked(u, s, false);
    await audit(u.id, "unblocked", s.name);
  }
  return json({ ok: true });
}

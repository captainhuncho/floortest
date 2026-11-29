import { fail, json } from "@/lib/api-v1";
import { settingsUser } from "@/lib/app-settings";
import { q } from "@/lib/db";

export const runtime = "nodejs";

/**
 * GET one of the signed-in person's own receiver emails, as stored: plain text, with sign-in codes and private links
 * already replaced by HIDDEN (src/lib/mail.ts `secrets`; tests/receiver-mail-hidden.test.ts). Anyone else's id, or one
 * that doesn't exist, gets the same 404. The app shows the body as text only.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await settingsUser(req, "app_settings_read", 600);
  if (u instanceof Response) return u;
  const raw = (await ctx.params).id;
  const id = /^\d{1,15}$/.test(raw) ? Number(raw) : NaN;
  const m = Number.isSafeInteger(id)
    ? await q.get<{ id: number; subject: string; body: string; status: string; created_at: number }>(
        "SELECT id, subject, body, status, created_at FROM outbox WHERE id = ? AND user_id = ? AND audience = 'receiver'",
        id,
        u.id,
      )
    : undefined;
  if (!m) return fail("Not found.", 404);
  return json({ id: Number(m.id), subject: m.subject, body: m.body, status: m.status, sentAt: Number(m.created_at) });
}

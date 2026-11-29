import { json } from "@/lib/api-v1";
import { settingsUser } from "@/lib/app-settings";
import { q } from "@/lib/db";

export const runtime = "nodejs";

/** GET the last 20 emails FloorTest sent the signed-in person as a receiver (board #212): subject, status and time only. */
export async function GET(req: Request) {
  const u = await settingsUser(req, "app_settings_read", 600);
  if (u instanceof Response) return u;
  const rows = await q.all<{ id: number; subject: string; status: string; created_at: number }>(
    "SELECT id, subject, status, created_at FROM outbox WHERE user_id = ? AND audience = 'receiver' ORDER BY created_at DESC LIMIT 20",
    u.id,
  );
  return json({ emails: rows.map((m) => ({ id: Number(m.id), subject: m.subject, status: m.status, sentAt: Number(m.created_at) })) });
}

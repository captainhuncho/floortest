import "server-only";
import { cleanLines } from "@/lib/clean-text";
import { now, q } from "@/lib/db";
import { sendReopenAlerts } from "@/lib/reopen";

/** Pausing your link (Settings on the web, the app's /api/v1/settings/pause and resume): the desk id from the session only. */
export const PAUSE_MESSAGE_MAX = 280;

/** "Until 12 Oct" means back on the morning of the 12th, the receiver's local time; a past or missing date means no end date. */
export function pauseUntil(until: string, offsetMinutes: number, at = now()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return null;
  const t = Date.parse(`${until}T00:00:00Z`) + (Number.isFinite(offsetMinutes) ? offsetMinutes : 0) * 60_000;
  return Number.isFinite(t) && t > at ? t : null;
}

export async function pauseDesk(deskId: number, message: string, untilAt: number | null) {
  const text = cleanLines(message, PAUSE_MESSAGE_MAX);
  await q.run("UPDATE users SET paused_at = ?, pause_until = ?, pause_message = ? WHERE id = ?", now(), untilAt, text, deskId);
  return text;
}

export async function resumeDesk(deskId: number) {
  await q.run("UPDATE users SET paused_at = NULL, pause_until = NULL WHERE id = ?", deskId);
  await sendReopenAlerts(deskId, { inRequest: true });
}

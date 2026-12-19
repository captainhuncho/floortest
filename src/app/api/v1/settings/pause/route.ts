import { revalidatePath } from "next/cache";
import { fail, json, readJsonObject, V1_MAX_BODY } from "@/lib/api-v1";
import { CHECK_SETTINGS, receivingView, deskSettingsUser, str } from "@/lib/app-settings";
import { audit } from "@/lib/audit";
import { PAUSE_MESSAGE_MAX, pauseDesk, pauseUntil } from "@/lib/link-pause";

export const runtime = "nodejs";

/**
 * POST { message?, until?: "YYYY-MM-DD", tzOffsetMinutes? }: pause the person's own link, as Settings does on the web.
 * Senders see the message on the link (as text). A past or missing date means no end date. An empty body pauses with
 * neither; one that can't be read (the connection dropped, bad JSON, too big) changes nothing.
 */
export async function POST(req: Request) {
  const u = await deskSettingsUser(req, "app_settings_pause", 20);
  if (u instanceof Response) return u;
  const b = await readJsonObject(req, V1_MAX_BODY);
  if (b === "too big") return fail("That's too much to send.", 413);
  if (!b) return fail(CHECK_SETTINGS, 400);
  const message = str(b.message, PAUSE_MESSAGE_MAX);
  const until = str(b.until, 10);
  const offset = b.tzOffsetMinutes === undefined ? 0 : b.tzOffsetMinutes;
  if (message === null || until === null || !Number.isInteger(offset) || (offset as number) < -840 || (offset as number) > 840) return fail(CHECK_SETTINGS, 400);
  const text = await pauseDesk(u.id, message ?? "", pauseUntil(until ?? "", offset as number));
  await audit(u.id, "link_paused", text);
  revalidatePath(`/${u.handle}`);
  return json(await receivingView(u.id));
}

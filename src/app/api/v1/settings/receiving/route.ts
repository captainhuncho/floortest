import { body, fail, json } from "@/lib/api-v1";
import { bool, CHECK_SETTINGS, receivingView, deskSettingsUser } from "@/lib/app-settings";
import { audit } from "@/lib/audit";
import { setReroute } from "@/lib/settings-save";

export const runtime = "nodejs";

/** GET receiving and pause facts (board #212): link moves when a callout closes, paused or not, blocked senders (name, date). */
export async function GET(req: Request) {
  const u = await deskSettingsUser(req, "app_settings_read", 600);
  if (u instanceof Response) return u;
  return json(await receivingView(u.id));
}

/** POST { rerouteClosed: boolean }: the website's setRerouteClosed, on the person's own desk. */
export async function POST(req: Request) {
  const u = await deskSettingsUser(req, "app_settings_receiving", 60);
  if (u instanceof Response) return u;
  const on = bool((await body(req)).rerouteClosed);
  if (on === undefined || on === null) return fail(CHECK_SETTINGS, 400);
  await setReroute(u.id, on);
  await audit(u.id, "settings_updated", on ? "link moves to an open collection when a callout closes" : "link stays put when a callout closes");
  return json(await receivingView(u.id));
}

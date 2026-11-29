import { body, fail, json } from "@/lib/api-v1";
import { alertsView, bool, CHECK_SETTINGS, hourOf, settingsUser, str } from "@/lib/app-settings";
import { audit } from "@/lib/audit";
import { saveAlerts } from "@/lib/settings-save";

export const runtime = "nodejs";

/** GET the signed-in person's email alerts (board #212): mode, digest hour, quiet hours, timezone, email types. */
export async function GET(req: Request) {
  const u = await settingsUser(req, "app_settings_read", 600);
  if (u instanceof Response) return u;
  return json(await alertsView(u.id));
}

/**
 * POST any of { mode, digestHour, quiet, quietStart, quietEnd, tz, alerts, product, marketing }: the website's rules
 * (updateNotifications); missing keys keep their value. Hours are whole numbers 0–23; an unknown timezone becomes UTC.
 */
export async function POST(req: Request) {
  const u = await settingsUser(req, "app_settings_alerts", 30);
  if (u instanceof Response) return u;
  const b = await body(req);
  const now = await alertsView(u.id);
  const mode = b.mode === undefined ? now.mode : b.mode;
  if (mode !== "instant" && mode !== "digest" && mode !== "off") return fail(CHECK_SETTINGS, 400);
  const digestHour = hourOf(b.digestHour);
  const qs = hourOf(b.quietStart);
  const qe = hourOf(b.quietEnd);
  const quiet = bool(b.quiet);
  const flags = { alerts: bool(b.alerts), product: bool(b.product), marketing: bool(b.marketing) };
  const tzIn = str(b.tz, 64);
  if ([digestHour, qs, qe].includes(false) || digestHour === null || [quiet, tzIn, ...Object.values(flags)].includes(null)) return fail(CHECK_SETTINGS, 400);
  let tz = tzIn === undefined ? now.tz : (tzIn as string).slice(0, 64) || "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
  } catch {
    tz = "UTC";
  }
  // quiet: false clears quiet hours; quiet: true (or new hours) sets them.
  const off = quiet === false;
  const problem = await saveAlerts(u.actor_id, u.id, {
    mode,
    digestHour: (digestHour as number | undefined) ?? now.digestHour,
    quietStart: off ? null : qs === undefined ? now.quietStart : (qs as number | null),
    quietEnd: off ? null : qe === undefined ? now.quietEnd : (qe as number | null),
    alerts: flags.alerts ?? now.alerts,
    product: flags.product ?? now.product,
    marketing: flags.marketing ?? now.marketing,
    tz,
  });
  if (problem) return fail(problem, 500);
  await audit(u.id, "notifications_updated");
  return json(await alertsView(u.id));
}

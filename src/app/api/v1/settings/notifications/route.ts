import { fail, json, readJsonObject, V1_MAX_BODY } from "@/lib/api-v1";
import { alertsView, bool, CHECK_SETTINGS, hourOf, settingsUser, str } from "@/lib/app-settings";
import { audit } from "@/lib/audit";
import { choicesFor, KIND_CHANNELS, readChoices, saveChoices } from "@/lib/notification-prefs";
import { saveAlerts } from "@/lib/settings-save";

export const runtime = "nodejs";

/** The person whose choices these are: on a team desk, the member signed in, not the desk. */
const personOf = (u: { id: number; actor_id?: number | null }) => u.actor_id ?? u.id;

const view = async (u: { id: number; actor_id?: number | null }) => ({ ...(await alertsView(u.id)), kinds: await choicesFor(personOf(u)), kindChoices: KIND_CHANNELS });

/**
 * GET the signed-in person's email alerts (board #212): mode, digest hour, quiet hours, timezone, email types, and
 * kinds, a choice per kind of notification (board #434), with kindChoices, what each kind may be set to (security is
 * always email and can't be changed).
 */
export async function GET(req: Request) {
  const u = await settingsUser(req, "app_settings_read", 600);
  if (u instanceof Response) return u;
  return json(await view(u));
}

/**
 * POST any of { mode, digestHour, quiet, quietStart, quietEnd, tz, alerts, product, marketing, kinds }: the website's
 * rules (updateNotifications); missing keys keep their value. Hours are whole numbers 0–23; an unknown timezone becomes
 * UTC. kinds is a partial map of kind to one of its kindChoices; an unknown kind, or a choice that kind doesn't allow
 * (security set to anything but email, email for a kind that is never emailed), rejects the whole request.
 */
export async function POST(req: Request) {
  const u = await settingsUser(req, "app_settings_alerts", 30);
  if (u instanceof Response) return u;
  const b = await readJsonObject(req, V1_MAX_BODY);
  if (b === "too big") return fail("That's too much to send.", 413);
  if (!b) return fail("Bad request", 400);
  const now = await alertsView(u.id);
  const mode = b.mode === undefined ? now.mode : b.mode;
  if (mode !== "instant" && mode !== "digest" && mode !== "off") return fail(CHECK_SETTINGS, 400);
  const digestHour = hourOf(b.digestHour);
  const qs = hourOf(b.quietStart);
  const qe = hourOf(b.quietEnd);
  const quiet = bool(b.quiet);
  const flags = { alerts: bool(b.alerts), product: bool(b.product), marketing: bool(b.marketing) };
  const tzIn = str(b.tz, 64);
  const kinds = b.kinds === undefined ? {} : readChoices(b.kinds);
  if (!kinds) return fail(CHECK_SETTINGS, 400);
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
  if (Object.keys(kinds).length) await saveChoices(personOf(u), kinds);
  await audit(u.id, "notifications_updated");
  return json(await view(u));
}

import { body, fail } from "@/lib/api-v1";
import { settingsUser } from "@/lib/app-settings";
import { appStepUp, notAccountOwner, setAppSigninAlerts } from "@/lib/app-security";

export const runtime = "nodejs";

/**
 * POST { on, password?, code? }: sign-in alerts. Turning them on needs nothing more; turning them off needs the
 * website's check (password, and the two-step code when it's on) and emails a notice.
 */
export async function POST(req: Request) {
  const u = await settingsUser(req, "app_security_alerts", 30);
  if (u instanceof Response) return u;
  const owner = notAccountOwner(u);
  if (owner) return owner;
  const b = await body(req);
  if (typeof b.on !== "boolean") return fail("Say whether sign-in alerts are on or off.", 400);
  if (!b.on) {
    const denied = await appStepUp(u.id, b);
    if (denied) return denied;
  }
  return setAppSigninAlerts(u, b.on);
}

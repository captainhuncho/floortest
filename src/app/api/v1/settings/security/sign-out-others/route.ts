import { body, unauthorized } from "@/lib/api-v1";
import { settingsUser } from "@/lib/app-settings";
import { appStepUp, bearerSession, notAccountOwner, signOutOtherDevices } from "@/lib/app-security";

export const runtime = "nodejs";

/**
 * POST { password, code? }: signs out every other device (browsers, other phones, the ops area) after the website's
 * check, and answers { ended, accessToken, refreshToken, expiresIn }: this phone's new tokens, as its old ones end too.
 */
export async function POST(req: Request) {
  const u = await settingsUser(req, "app_security_others", 30);
  if (u instanceof Response) return u;
  const owner = notAccountOwner(u);
  if (owner) return owner;
  const current = bearerSession(req);
  if (!current) return unauthorized();
  const denied = await appStepUp(u.id, await body(req));
  if (denied) return denied;
  return signOutOtherDevices(u, current);
}

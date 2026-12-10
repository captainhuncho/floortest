import { json } from "@/lib/api-v1";
import { settingsUser } from "@/lib/app-settings";
import { bearerSession, notAccountOwner, securityView } from "@/lib/app-security";

export const runtime = "nodejs";

/**
 * GET the app's Sign-in and security screen (board #470): email and any pending change, two-step and sign-in alerts on
 * or off, every signed-in device (this phone marked current) and the passkeys. The website's Security page rules.
 */
export async function GET(req: Request) {
  const u = await settingsUser(req, "app_security_read", 600);
  if (u instanceof Response) return u;
  const owner = notAccountOwner(u);
  if (owner) return owner;
  return json(await securityView(u, bearerSession(req)));
}

import { unauthorized } from "@/lib/api-v1";
import { settingsUser } from "@/lib/app-settings";
import { bearerSession, notAccountOwner, sendAppSetPasswordCode } from "@/lib/app-security";

export const runtime = "nodejs";

/** POST {}: emails a 6-digit code to set a password to the account's own confirmed address. { ok: true }, or 429. */
export async function POST(req: Request) {
  const u = await settingsUser(req, "app_security_password_code", 30);
  if (u instanceof Response) return u;
  const owner = notAccountOwner(u);
  if (owner) return owner;
  const current = bearerSession(req);
  if (!current) return unauthorized();
  return sendAppSetPasswordCode(u, current);
}

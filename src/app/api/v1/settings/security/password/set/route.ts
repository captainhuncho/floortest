import { body, unauthorized } from "@/lib/api-v1";
import { settingsUser } from "@/lib/app-settings";
import { bearerSession, notAccountOwner, setAppPasswordWithCode } from "@/lib/app-security";

export const runtime = "nodejs";

/**
 * POST { code, password, confirm }: sets the password with the emailed code, signs out every other device and answers
 * { ok, accessToken, refreshToken, expiresIn }: this phone's new tokens, as its old ones end too.
 */
export async function POST(req: Request) {
  const u = await settingsUser(req, "app_security_password_set", 30);
  if (u instanceof Response) return u;
  const owner = notAccountOwner(u);
  if (owner) return owner;
  const current = bearerSession(req);
  if (!current) return unauthorized();
  return setAppPasswordWithCode(u, current, await body(req));
}

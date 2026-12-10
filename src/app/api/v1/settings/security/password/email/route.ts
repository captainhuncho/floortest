import { settingsUser } from "@/lib/app-settings";
import { mailAppResetLink, notAccountOwner } from "@/lib/app-security";

export const runtime = "nodejs";

/** POST {}: emails a link to set a new password to the account's own address. Always { ok: true }. */
export async function POST(req: Request) {
  const u = await settingsUser(req, "app_security_password_email", 30);
  if (u instanceof Response) return u;
  const owner = notAccountOwner(u);
  if (owner) return owner;
  return mailAppResetLink(u);
}

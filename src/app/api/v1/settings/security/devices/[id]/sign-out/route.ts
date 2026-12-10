import { settingsUser } from "@/lib/app-settings";
import { bearerSession, notAccountOwner, signOutOneDevice } from "@/lib/app-security";

export const runtime = "nodejs";

/**
 * POST: signs out one of the account's own devices by its id from GET /api/v1/settings/security. Never this phone
 * (that's Sign out); an unknown id, another account's or one already signed out gets the same 404.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await settingsUser(req, "app_security_signout", 30);
  if (u instanceof Response) return u;
  const owner = notAccountOwner(u);
  if (owner) return owner;
  return signOutOneDevice(u, String((await params).id ?? ""), bearerSession(req));
}

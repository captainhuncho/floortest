import { appDesk } from "@/lib/app-desk";
import { body, unauthorized } from "@/lib/api-v1";
import { invite } from "@/lib/app-team-settings";

export const runtime = "nodejs";

/** Invite someone { email, role: "member" | "admin" } → 201 { invite }. The website's rules, limits and email. */
export async function POST(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  return invite(u, await body(req));
}

import { appDesk } from "@/lib/app-desk";
import { unauthorized } from "@/lib/api-v1";
import { readTeam } from "@/lib/app-team-settings";

export const runtime = "nodejs";

/** The Team screen's one read (board #534): role, two-step, seats, the owner, members and waiting invites. 404 when teams are off. */
export async function GET(req: Request) {
  const u = await appDesk(req, "member");
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  return readTeam(u);
}

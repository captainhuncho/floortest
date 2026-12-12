import { revalidatePath } from "next/cache";
import { json } from "@/lib/api-v1";
import { receivingView, deskSettingsUser } from "@/lib/app-settings";
import { audit } from "@/lib/audit";
import { resumeDesk } from "@/lib/link-pause";

export const runtime = "nodejs";

/** POST: take the pause off the person's own link; anyone waiting for it to reopen gets their one email (sendReopenAlerts). */
export async function POST(req: Request) {
  const u = await deskSettingsUser(req, "app_settings_pause", 20);
  if (u instanceof Response) return u;
  await resumeDesk(u.id);
  await audit(u.id, "link_resumed");
  revalidatePath(`/${u.handle}`);
  return json(await receivingView(u.id));
}

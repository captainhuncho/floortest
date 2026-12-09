import { appUser } from "@/lib/app-auth";
import { currentPerson } from "@/lib/auth";
import { heardLink } from "@/lib/music-links";
import { ipFrom } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Who is listening, if signed in (the website person or the app): the link's maker is never counted. Read only. */
async function viewer(req: Request) {
  const [person, app] = await Promise.all([currentPerson(), appUser(req)]);
  return [person?.id, app?.id].filter((n): n is number => typeof n === "number");
}

export async function POST(req: Request) {
  return heardLink(req, ipFrom(req.headers), await viewer(req));
}

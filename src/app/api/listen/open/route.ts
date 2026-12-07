import { openLink } from "@/lib/music-links";
import { ipFrom } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return openLink(req, ipFrom(req.headers));
}

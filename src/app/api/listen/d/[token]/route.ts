import { serveMedia } from "@/lib/music-links";
import { ipFrom } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: RouteContext<"/api/listen/d/[token]">) {
  return serveMedia(req, ipFrom(req.headers), "d", (await ctx.params).token);
}

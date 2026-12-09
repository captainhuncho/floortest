import { serveMedia } from "@/lib/music-links";
import { ipFrom } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: RouteContext<"/api/listen/a/[token]">) {
  return serveMedia(req, ipFrom(req.headers), "a", (await ctx.params).token);
}

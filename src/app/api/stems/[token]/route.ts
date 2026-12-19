import { asNumber, asText } from "@/lib/clean-text";
import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/api-v1";
import { PUBLIC_JSON_MAX } from "@/lib/body-limit";
import { senderProvenFor, NOT_AVAILABLE } from "@/lib/receipt-proof";
import { IntakeError } from "@/lib/intake";
import { ipFrom } from "@/lib/ratelimit";
import { startStemUpload } from "@/lib/stems";

export const runtime = "nodejs";

/** Step 1 of a stem upload from the sender's receipt page. Body: { fileName, size }. */
export async function POST(req: Request, ctx: RouteContext<"/api/stems/[token]">) {
  // Only the receipt's sender, proven on the server (src/lib/receipt-proof.ts); anyone else gets the unknown-link answer.
  if (!(await senderProvenFor((await ctx.params).token))) return NextResponse.json({ error: NOT_AVAILABLE }, { status: 404 });
  const read = await readJsonObject(req, PUBLIC_JSON_MAX);
  if (read === "too big") return Response.json({ error: "That request is too big." }, { status: 413 });
  const body = read ?? {};
  try {
    const res = await startStemUpload((await ctx.params).token, asText(body.fileName).slice(0, 255), asNumber(body.size), ipFrom(req.headers));
    return NextResponse.json(res);
  } catch (e) {
    if (e instanceof IntakeError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[stems:start]", e);
    return NextResponse.json({ error: "Couldn't start the upload. Nothing was sent. Try again." }, { status: 500 });
  }
}

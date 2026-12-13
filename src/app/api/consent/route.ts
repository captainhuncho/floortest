import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/api-v1";
import { CONSENT_COOKIE, CONSENT_MAX_AGE, parseConsent } from "@/lib/consent";
import { allow, requestIp } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * The cookie banner's choice, set by the server (board #562). Safari keeps a cookie written by the page's own script
 * for 7 days at most, so the banner came back every week; a cookie the server sets lasts the year it says. The banner
 * still writes its own copy first, so the choice takes effect at once; this makes it last.
 * POST { value: "accepted" | "rejected" } sets it; DELETE ("Cookie settings") clears it. Our own pages only.
 */
const MAX_BODY = 64;

function ownPage(req: Request) {
  // Stricter than the proxy's cross-site check: a request with no browser origin headers isn't the banner either.
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = req.headers.get("origin");
  return origin !== null && origin === new URL(req.url).origin;
}

function withCookie(req: Request, value: string, maxAge: number, status = 204) {
  const res = new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } });
  const secure = new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  res.headers.append("Set-Cookie", `${CONSENT_COOKIE}=${value}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure ? "; Secure" : ""}`);
  return res;
}

const refuse = (status: number) => NextResponse.json({ error: "Not allowed." }, { status, headers: { "Cache-Control": "no-store" } });

async function guard(req: Request) {
  if (!ownPage(req)) return refuse(403);
  if (!(await allow("consent", await requestIp(), 30, 60_000))) return refuse(429);
  return null;
}

export async function POST(req: Request) {
  const stop = await guard(req);
  if (stop) return stop;
  const body = await readJsonObject(req, MAX_BODY);
  const value = body && body !== "too big" ? parseConsent(typeof body.value === "string" ? body.value : null) : null;
  if (!value) return refuse(400);
  return withCookie(req, value, CONSENT_MAX_AGE);
}

export async function DELETE(req: Request) {
  const stop = await guard(req);
  if (stop) return stop;
  return withCookie(req, "", 0);
}

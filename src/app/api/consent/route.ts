import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/api-v1";
import { type Consent, CONSENT_COOKIE, CONSENT_MAX_AGE, CONSENT_SEQ_COOKIE, parseConsent, parseSeq, seqFromCookieHeader } from "@/lib/consent";
import { allow, requestIp } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * The cookie banner's choice, set by the server (board #562). Safari keeps a cookie written by the page's own script
 * for 7 days at most, so the banner came back every week; a cookie the server sets lasts the year it says. The banner
 * still writes its own copy first, so the choice takes effect at once; this makes it last.
 * POST { value: "accepted" | "rejected", seq } sets it; DELETE { seq } ("Cookie settings") clears it. Our own pages only.
 * `seq` is the banner's sequence number for that action (src/lib/consent.ts): a write older than the one this browser
 * already holds is ignored, so the visitor's last action wins whatever order the requests arrive in (Safety, 14 Dec).
 */
const MAX_BODY = 96;
/** A sequence number may run ahead of the server's clock by this much (clock skew), no more. */
const SEQ_AHEAD_MS = 60 * 60_000;

function ownPage(req: Request) {
  // Stricter than the proxy's cross-site check: a request with no browser origin headers isn't the banner either.
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = req.headers.get("origin");
  return origin !== null && origin === new URL(req.url).origin;
}

function withCookies(req: Request, consent: Consent, seq: number) {
  const res = new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  const flags = `Path=/; SameSite=Lax${new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https" ? "; Secure" : ""}`;
  res.headers.append("Set-Cookie", `${CONSENT_COOKIE}=${consent ?? ""}; Max-Age=${consent ? CONSENT_MAX_AGE : 0}; ${flags}`);
  res.headers.append("Set-Cookie", `${CONSENT_SEQ_COOKIE}=${seq}; Max-Age=${CONSENT_MAX_AGE}; ${flags}`);
  return res;
}

/** The action's number, if it is one we can use: positive, whole, and not far ahead of now. */
function seqOf(body: Record<string, unknown>) {
  const seq = parseSeq(body.seq);
  return seq && seq <= (Date.now() + SEQ_AHEAD_MS) * 1000 ? seq : null;
}

/** Applies the action unless this browser already holds a newer one; either way the answer is the same 204. */
function apply(req: Request, consent: Consent, seq: number) {
  const held = seqFromCookieHeader(req.headers.get("cookie") ?? "") ?? 0;
  if (seq < held) return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  return withCookies(req, consent, seq);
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
  if (!body || body === "too big") return refuse(400);
  const value = parseConsent(typeof body.value === "string" ? body.value : null);
  const seq = seqOf(body);
  if (!value || !seq) return refuse(400);
  return apply(req, value, seq);
}

export async function DELETE(req: Request) {
  const stop = await guard(req);
  if (stop) return stop;
  const body = await readJsonObject(req, MAX_BODY);
  const seq = body && body !== "too big" ? seqOf(body) : null;
  if (!seq) return refuse(400);
  return apply(req, null, seq);
}

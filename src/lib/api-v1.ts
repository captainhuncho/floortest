import "server-only";
import { NextResponse } from "next/server";

/** Small helpers shared by the /api/v1 routes (the mobile app's API). Errors are always `{ error }` with a status. */
export const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
export const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status);
export const unauthorized = () => fail("Sign in again.", 401);
export async function body(req: Request): Promise<Record<string, unknown>> {
  return ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
}

/**
 * The body when it is one JSON object of at most `max` bytes, whatever Content-Length claims: "too big" past that,
 * null for anything else (bad JSON, an array, a string). Read in pieces, so a huge body is never held whole.
 */
export async function readJsonObject(req: Request, max: number): Promise<Record<string, unknown> | null | "too big"> {
  if (Number(req.headers.get("content-length") || 0) > max) return "too big";
  let text = "";
  if (req.body) {
    const reader = req.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => {});
        return "too big";
      }
      parts.push(value);
    }
    text = Buffer.concat(parts).toString("utf8");
  }
  try {
    const v = JSON.parse(text || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

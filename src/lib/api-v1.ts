import "server-only";
import { NextResponse } from "next/server";

import { readLimited } from "@/lib/body-limit";

/** Small helpers shared by the /api/v1 routes (the mobile app's API). Errors are always `{ error }` with a status. */
export const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
export const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status);
export const unauthorized = () => fail("Sign in again.", 401);
/** The most any /api/v1 JSON body may be: the biggest real one (a send's details) is a few KB. */
export const V1_MAX_BODY = 32 * 1024;
/**
 * A route's JSON body, or {} when it isn't a JSON object or is over V1_MAX_BODY. Reading stops once the limit is
 * passed, so one request never holds more than that in memory; an oversized body then fails the route's own checks,
 * like any other body that doesn't fit.
 */
export async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await readLimited(req, V1_MAX_BODY);
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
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

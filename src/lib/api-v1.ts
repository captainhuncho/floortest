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
 * A route's JSON body, or {} when it isn't a JSON object, is over V1_MAX_BODY, or never arrived whole. Only for a route
 * whose own checks refuse {}, or where {} changes nothing: one that acts on an empty body uses readJsonObject. Reading
 * stops once the limit is passed, so one request never holds more than that in memory.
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
 * {} for an empty body, null for anything else (bad JSON, an array, a string, a connection that dropped). Read in pieces, so a huge body is never held whole.
 */
export async function readJsonObject(req: Request, max: number): Promise<Record<string, unknown> | null | "too big"> {
  const text = await readLimited(req, max);
  if (text === null) return "too big";
  try {
    const v = JSON.parse(text || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

import { NextResponse } from "next/server";

// Board #424: any /api/* path that no route handles answers 404 JSON for every method, instead of the HTML not-found
// page. Real routes always win over this catch-all. The body names nothing about the stack.
const notFound = () => NextResponse.json({ error: "Not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });

export const GET = notFound;
export const HEAD = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
export const OPTIONS = notFound;

import { NextResponse } from "next/server";
import { atLeast } from "@/lib/account-members";
import { currentDeskForChange, viewingAs } from "@/lib/auth";
import { removeLinkImage, saveLinkImage } from "@/lib/link-image";

export const runtime = "nodejs";

/** Upload or replace the receiver's cover photo (small, so it comes through the app). */
export async function POST(req: Request) {
  // A support "view as" session is read-only.
  const user = (await viewingAs()) ? null : await currentDeskForChange();
  if (user instanceof Response) return user;
  if (!user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  // The link's cover is part of the public page: the owner and A&R / Admin, never a Member (the page hides it; this is the guard).
  if (!atLeast(user.role, "admin")) return NextResponse.json({ error: "Only the owner or an A&R / Admin can change the cover." }, { status: 403 });
  const r = await saveLinkImage(user.id, req);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}

export async function DELETE() {
  const user = (await viewingAs()) ? null : await currentDeskForChange();
  if (user instanceof Response) return user;
  if (!user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  // The link's cover is part of the public page: the owner and A&R / Admin, never a Member (the page hides it; this is the guard).
  if (!atLeast(user.role, "admin")) return NextResponse.json({ error: "Only the owner or an A&R / Admin can change the cover." }, { status: 403 });
  await removeLinkImage(user.id);
  return NextResponse.json({ ok: true });
}

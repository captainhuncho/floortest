import { fail, json, unauthorized } from "@/lib/api-v1";
import { appUserAgreed } from "@/lib/app-auth";
import { coverUrl } from "@/lib/cover-url";
import { q, type User } from "@/lib/db";
import { removeLinkImage, saveLinkImage } from "@/lib/link-image";
import { allow } from "@/lib/ratelimit";

export const runtime = "nodejs";

const DAY = 86_400_000;

/** The signed-in person, with today's upload count checked before any work (20 a day: each one runs the image step). */
async function owner(req: Request, bucket: string): Promise<Pick<User, "id" | "handle" | "cover_key"> | Response> {
  const u = await appUserAgreed(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow(bucket, String(u.id), 20, DAY))) return fail("Too many changes today. Try again tomorrow.", 429);
  // The current key comes from the database, never from the request.
  return (await q.get<Pick<User, "id" | "handle" | "cover_key">>("SELECT id, handle, cover_key FROM users WHERE id = ?", u.id))!;
}

/**
 * POST a multipart `file`: the photo on the person's link (owner, 29 Nov: the profile image is the cover). The
 * website's rules (src/lib/link-image.ts): 8 MB read with a hard cap, JPG/PNG/WebP by its bytes, re-encoded to WebP
 * without metadata. Own account only: the app user is always the owner of their own desk.
 */
export async function POST(req: Request) {
  const u = await owner(req, "app_link_image");
  if (u instanceof Response) return u;
  const r = await saveLinkImage(u, req);
  if ("error" in r) return fail(r.error, r.status);
  return json({ imageUrl: coverUrl(u.handle, r.key) });
}

/** DELETE removes the photo; the file goes through the deletion queue. */
export async function DELETE(req: Request) {
  const u = await owner(req, "app_link_image");
  if (u instanceof Response) return u;
  await removeLinkImage(u);
  return json({ imageUrl: null });
}

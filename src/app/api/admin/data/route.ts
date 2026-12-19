import { logAdmin, requireAdminAction } from "@/lib/admin";
import { readLimited } from "@/lib/body-limit";
import { normalEmail } from "@/lib/email-normal";
import { currentOpsAdmin } from "@/lib/ops";
import { dataFor } from "@/lib/privacy";

export const runtime = "nodejs";

const MAX_BODY = 4096;
const EMAIL_RE = /^[^\s@\0]+@[^\s@\0]+\.[^\s@\0]+$/;

/**
 * POST /api/admin/data (form field `email`): everything dataFor() holds about one address, as a JSON file, for a privacy
 * request. The address comes in the body, so this download puts it in no address bar or request log. An address nobody has
 * used gets the same file with empty lists.
 */
export async function POST(req: Request) {
  // Signed out: 303, so the browser opens the sign-in page without sending the form on to it.
  if (!(await currentOpsAdmin())) return new Response(null, { status: 303, headers: { Location: "/ops-login", "Cache-Control": "private, no-store" } });
  const a = await requireAdminAction("super");
  const body = await readLimited(req, MAX_BODY);
  const email = normalEmail(new URLSearchParams(body ?? "").get("email") ?? "");
  if (email.length > 200 || !EMAIL_RE.test(email)) return new Response("Give an email address.", { status: 400, headers: { "Cache-Control": "private, no-store" } });
  const data = await dataFor(email);
  // Logged before the file leaves: no log entry, no file.
  await logAdmin(a.id, "exported data (privacy request)", email.replace(/^(.{2}).*@/, "$1…@"));
  // What we don't hold is null, never left out, so every file has the same parts. Our own row numbers stay out.
  const part = (key: string, value: unknown) => (key === "id" ? undefined : (value ?? null));
  return new Response(JSON.stringify({ exported_at: new Date().toISOString(), ...data }, part, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="floortest-data-${email.replace(/[^a-z0-9.@_-]/g, "_")}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}

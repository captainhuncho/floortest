import { logAdmin, requireAdminAction } from "@/lib/admin";
import { readLimited } from "@/lib/body-limit";
import { normalEmail } from "@/lib/email-normal";
import { currentOpsAdmin } from "@/lib/ops";
import { dataFor } from "@/lib/privacy";

export const runtime = "nodejs";

const MAX_BODY = 4096;
const EMAIL_RE = /^[^\s@\0]+@[^\s@\0]+\.[^\s@\0]+$/;

const PRIVATE = { "Cache-Control": "private, no-store" };
/** 303, so the browser opens that page without sending the form, and the address in it, on to it. */
const seeOther = (page: string) => new Response(null, { status: 303, headers: { Location: page, ...PRIVATE } });

/**
 * POST /api/admin/data (form field `email`): everything dataFor() holds about one address, as a JSON file, for a privacy
 * request. The address comes in the body, so this download puts it in no address bar or request log. An address nobody has
 * used gets the same file with empty lists.
 */
export async function POST(req: Request) {
  if (!(await currentOpsAdmin())) return seeOther("/ops-login");
  let a;
  try {
    a = await requireAdminAction("super");
  } catch (e) {
    // Its redirect (staff without this role, already logged) would leave a route as a 307, which posts the form again.
    const [kind, , page] = String((e as { digest?: unknown } | null)?.digest ?? "").split(";");
    if (kind === "NEXT_REDIRECT" && page) return seeOther(page);
    throw e;
  }
  const body = await readLimited(req, MAX_BODY);
  if (body === null) return new Response("That's too much to send.", { status: 413, headers: PRIVATE });
  const email = normalEmail(new URLSearchParams(body).get("email") ?? "");
  if (email.length > 200 || !EMAIL_RE.test(email)) return new Response("Give an email address.", { status: 400, headers: PRIVATE });
  const data = await dataFor(email);
  // Logged before the file leaves: no log entry, no file.
  await logAdmin(a.id, "exported data (privacy request)", email.replace(/^(.{2}).*@/, "$1…@"));
  // What we don't hold is null, never left out, so every file has the same parts. Our own row numbers stay out.
  const part = (key: string, value: unknown) => (key === "id" ? undefined : (value ?? null));
  return new Response(JSON.stringify({ exported_at: new Date().toISOString(), ...data }, part, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="floortest-data-${email.replace(/[^a-z0-9.@_-]/g, "_")}.json"`,
      ...PRIVATE,
    },
  });
}

import crypto from "node:crypto";

import { fail, json } from "@/lib/api-v1";
import { isDeviceId } from "@/lib/app-email-code";
import { allow, claim, handBack, requestIp } from "@/lib/ratelimit";
import { httpsLink } from "@/lib/safe-links";
import { addToWaitlist, waitlistEmail } from "@/lib/waitlist";
import { isWaitlistRole } from "@/lib/waitlist-roles";

export const runtime = "nodejs";

const DAY = 24 * 3_600_000;
/** A request body bigger than this is refused before it's read in full. */
export const WAITLIST_MAX_BODY = 2048;
/**
 * The app has no bot check (owner, B1), so caps stand in front: per connection, per email and in all are the real
 * ones; per install is an extra brake only (the app picks its own id). Kept low: anyone can list someone else's email.
 */
export const APP_WAITLIST_CAPS = { ipDay: 5, emailDay: 2, deviceDay: 5, allDay: 100 } as const;
/** One answer for a new email, one already listed and one with an account, so nothing tells them apart. */
const LISTED = { ok: true, message: "You're on the list. We'll email you when there's a place." };
/** One fixed answer for any detail that doesn't fit, which never repeats what was sent. */
const CHECK_DETAILS = "Check your details and try again.";
const HANDLE = /^[a-z0-9][a-z0-9_-]{1,29}$/;
const NAME_MAX = 100;
const LINK_MAX = 200;

/** The body as text, or null once it passes `max` bytes, whatever Content-Length claimed. */
async function readCapped(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get("content-length") || 0) > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

/** The body when it is one JSON object; anything else (bad JSON, an array, a string) is null. */
const parse = (text: string): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(text || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
};

type Details = { name: string; role: string; handle: string; link: string };

/**
 * The optional name, role, handle and link (board #186), each read by name, or null when one doesn't fit. Missing,
 * null or "" means none. The handle is only a wish, never reserved; the link is never fetched and is stored as https.
 */
function details(b: Record<string, unknown>): Details | null {
  const opt = (k: string) => (b[k] === undefined || b[k] === null ? "" : typeof b[k] === "string" ? b[k].trim() : null);
  const name = opt("name");
  const role = opt("role");
  const handle = opt("handle")?.toLowerCase() ?? null;
  const rawLink = opt("link");
  if (name === null || role === null || handle === null || rawLink === null) return null;
  if (Array.from(name).length > NAME_MAX) return null;
  if (role && !isWaitlistRole(role)) return null;
  if (handle && !HANDLE.test(handle)) return null;
  const link = rawLink ? httpsLink(rawLink) : "";
  if (link === null || rawLink.length > LINK_MAX || link.length > LINK_MAX) return null;
  return { name, role, handle, link };
}

/**
 * App "join the waitlist": { email, name?, role?, handle?, link?, deviceId? } → 202 { ok, message }. The website's
 * waitlist rules and insert (src/lib/waitlist.ts); nothing is emailed and the install id is never stored. Other keys
 * are ignored. 400 to show, 413 too big, 429 a cap.
 */
export async function POST(req: Request) {
  const text = await readCapped(req, WAITLIST_MAX_BODY);
  if (text === null) return fail("That request is too big.", 413);
  const b = parse(text);
  if (!b) return fail(CHECK_DETAILS, 400);
  const email = waitlistEmail(b.email);
  if (!email) return fail("Enter a valid email.", 400);
  if (b.deviceId !== undefined && !isDeviceId(b.deviceId)) return fail("Update the app to join the waitlist.", 400);
  // Checked before any cap, so a refused shape costs no try and writes nothing.
  const d = details(b);
  if (!d) return fail(CHECK_DETAILS, 400);
  // Every cap counts the try before anything is read or written, so a refusal says nothing about the list.
  if (!(await allow("app_waitlist_ip", await requestIp(), APP_WAITLIST_CAPS.ipDay, DAY))) return fail("Too many tries from this connection. Try again tomorrow.", 429);
  if (!(await allow("app_waitlist_email", email, APP_WAITLIST_CAPS.emailDay, DAY))) return fail("Too many tries with this email. Try again tomorrow.", 429);
  if (typeof b.deviceId === "string") {
    const device = crypto.createHash("sha256").update(`app-waitlist:${b.deviceId}`).digest("hex");
    if (!(await allow("app_waitlist_device", device, APP_WAITLIST_CAPS.deviceDay, DAY))) return fail("Too many tries from this device. Try again tomorrow.", 429);
  }
  // The shared total is taken last, so a try refused above never uses it, and handed back if the write fails.
  const slot = await claim("app_waitlist_all", "all", APP_WAITLIST_CAPS.allDay, DAY);
  if (slot === null) return fail("The waitlist is busy right now. Try again later.", 429);
  try {
    await addToWaitlist({ email, name: d.name, role: d.role, handle: d.handle, link: d.link, source: "app" });
  } catch (e) {
    await handBack(slot);
    // Only the error's code: a database message can quote the values, and no email goes in the logs.
    console.error("[waitlist] app entry failed", (e as { code?: string }).code ?? "error");
    return fail("Something went wrong. Try again.", 500);
  }
  return json(LISTED, 202);
}

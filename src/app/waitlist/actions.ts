"use server";

import { asText } from "@/lib/clean-text";
import { q } from "@/lib/db";
import { isProtectedHandle } from "@/lib/identity";
import { RESERVED_HANDLES } from "@/lib/plans";
import { allow, requestIp } from "@/lib/ratelimit";
import { BOT_MESSAGE, passedTurnstile } from "@/lib/turnstile";
import { addToWaitlist, waitlistEmail } from "@/lib/waitlist";
import { isWaitlistRole } from "@/lib/waitlist-roles";

export type WaitlistState = { ok?: boolean; error?: string } | undefined;

/** Public "request an invite". Quiet about duplicates so it can't be used to probe who's on the list. */
export async function joinWaitlist(_: WaitlistState, form: FormData): Promise<WaitlistState> {
  if (String(form.get("website") || "")) return { ok: true }; // bots fill the hidden field
  const email = waitlistEmail(form.get("email") || "");
  if (!email) return { error: "Enter a valid email." };
  if (!(await allow("waitlist_ip", await requestIp(), 5, 3_600_000))) return { error: "Too many tries from this connection. Try again in an hour." };
  if (!(await passedTurnstile(form.get("cf-turnstile-response"), await requestIp(), "waitlist"))) return { error: BOT_MESSAGE };
  const str = (k: string) => String(form.get(k) || "");
  // The shared insert (src/lib/waitlist.ts) trims and cuts each field to the same lengths as before.
  // A role outside the form's choices is stored as none (board #186), the same rule as the app.
  const role = str("role");
  await addToWaitlist({ email, name: str("name"), role: isWaitlistRole(role) ? role : "", link: str("link"), note: str("note"), handle: str("handle"), source: str("source") });
  return { ok: true };
}

const cleanHandle = (raw: string) => raw.toLowerCase().replace(/[^a-z0-9-_]/g, "").slice(0, 30);

/**
 * "Is this link name free?" for the home-page claim box. Only ever answers free/taken, and protected
 * names read as taken, so it can't be used to map the protected list. Rate-limited per network.
 */
export async function checkHandle(raw: string): Promise<"free" | "taken" | "invalid" | "slow"> {
  const h = cleanHandle(asText(raw));
  if (!/^[a-z0-9][a-z0-9-_]{1,29}$/.test(h)) return "invalid";
  if (!(await allow("handle_check", await requestIp(), 60, 3_600_000))) return "slow";
  if (RESERVED_HANDLES.has(h) || (await isProtectedHandle(h))) return "taken";
  return (await q.get("SELECT 1 FROM users WHERE handle = ?", h)) ? "taken" : "free";
}

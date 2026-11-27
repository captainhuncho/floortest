import "server-only";

import { q } from "@/lib/db";
import { normalEmail } from "@/lib/email-normal";
import { waitlistDeclined } from "@/lib/waitlist-no-thanks";

// The waitlist's one set of rules, shared by the website's "request an invite" (src/app/waitlist/actions.ts) and the
// app's POST /api/v1/waitlist. Each caller keeps its own guards (bot check, caps) in front of these.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The email as the waitlist stores it, or null when it isn't one. */
export function waitlistEmail(raw: unknown): string | null {
  const email = normalEmail(String(raw ?? "")).slice(0, 200);
  return EMAIL.test(email) ? email : null;
}

export type WaitlistEntry = { email: string; name?: string; role?: string; link?: string; note?: string; handle?: string; source?: string };

const cleanHandle = (raw: string) => raw.toLowerCase().replace(/[^a-z0-9-_]/g, "").slice(0, 30);
const cut = (v: string | undefined, max: number) => String(v ?? "").trim().slice(0, max);

/**
 * Adds the entry; an email already on the list is left as it was, so callers answer the same either way. An address
 * that chose "no thanks" on a waitlist invite (board #176) is skipped, with the same answer.
 */
export async function addToWaitlist(e: WaitlistEntry) {
  if (await waitlistDeclined(e.email)) return;
  await q.run(
    "INSERT INTO waitlist (email, name, role, link, note, handle, source, created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (email) DO NOTHING",
    e.email,
    cut(e.name, 100),
    cut(e.role, 40),
    cut(e.link, 200),
    cut(e.note, 500),
    cleanHandle(cut(e.handle, 40)),
    cut(e.source, 200),
    Date.now(),
  );
}

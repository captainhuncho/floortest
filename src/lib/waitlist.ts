import "server-only";

import { cleanLines, cleanText } from "./clean-text";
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
/** Trimmed and cut to `max` characters, counted by code point so an emoji or accent is never split in half. */
const cut = (v: string | undefined, max: number) => Array.from(String(v ?? "").trim()).slice(0, max).join("");
/** Control and text-direction characters, which could hide or reorder what Ops reads (Safety, board #186). */
const HIDDEN = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/** A name as the waitlist stores it: hidden characters taken out, then trimmed and cut to 100 characters. */
export const waitlistName = (raw: unknown) => cut(cleanText(String(raw ?? "").replace(HIDDEN, ""), 1000), 100);

/**
 * Adds the entry; an email already on the list is left as it was, so callers answer the same either way. An address
 * that chose "no thanks" on a waitlist invite (board #176) is skipped, with the same answer.
 */
export async function addToWaitlist(e: WaitlistEntry) {
  if (await waitlistDeclined(e.email)) return;
  await q.run(
    "INSERT INTO waitlist (email, name, role, link, note, handle, source, created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (email) DO NOTHING",
    e.email,
    waitlistName(e.name),
    cleanText(cut(e.role, 40), 80),
    cleanText(cut(e.link, 200), 400),
    cleanLines(cut(e.note, 500), 1000),
    cleanHandle(cut(e.handle, 40)),
    cleanText(cut(e.source, 200), 400),
    Date.now(),
  );
}

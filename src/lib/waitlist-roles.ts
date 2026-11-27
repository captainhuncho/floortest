// The waitlist's "What do you do?" choices (board #186). The website's two forms show these, the site action and the
// app's POST /api/v1/waitlist accept only these, and anything else is stored as no role.
export const WAITLIST_ROLES = ["DJ", "Label / A&R", "Curator / radio", "Artist / producer", "Other"] as const;

export type WaitlistRole = (typeof WAITLIST_ROLES)[number];

export const isWaitlistRole = (v: unknown): v is WaitlistRole => typeof v === "string" && (WAITLIST_ROLES as readonly string[]).includes(v);

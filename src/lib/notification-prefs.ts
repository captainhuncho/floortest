import "server-only";
import { asPerson, now, q, type Queryable } from "./db";

/**
 * A choice per kind of notification (board #434 part B, owner 8 Dec; table notification_prefs, migration 0169).
 * in_app: shown in the bell. email: shown in the bell and sent by email too (new tracks and warnings by the email
 * settings already in place; plays and downloads only in the daily digest, owner "Yes, digest only"). off: neither.
 * Per person, so on a team desk each member has their own. No row means the kind's default.
 */
export const NOTICE_KINDS = ["submissions", "deletions", "plays", "downloads", "opens", "requests", "security", "shared", "announcements", "collection_alerts", "team_notes"] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
export const CHANNELS = ["in_app", "email", "off"] as const;
export type Channel = (typeof CHANNELS)[number];
export type Choices = Record<NoticeKind, Channel>;

/**
 * What each kind may be set to: email only where an email is actually sent for it (new tracks; plays and downloads in
 * the daily digest). Security notices are always emailed and can't be changed (owner, 8 Dec: "Yes, security emails
 * always on"), so they are never stored.
 */
export const KIND_CHANNELS: Record<NoticeKind, readonly Channel[]> = {
  submissions: ["in_app", "email", "off"],
  deletions: ["in_app", "off"],
  plays: ["in_app", "email", "off"],
  downloads: ["in_app", "email", "off"],
  opens: ["in_app", "off"],
  requests: ["in_app", "off"],
  security: ["email"],
  shared: ["in_app", "off"],
  announcements: ["in_app", "off"],
  collection_alerts: ["in_app", "off"],
  team_notes: ["in_app", "off"],
};
const FIXED: readonly NoticeKind[] = NOTICE_KINDS.filter((k) => KIND_CHANNELS[k].length === 1);

export const DEFAULT_CHOICES: Choices = {
  submissions: "email",
  deletions: "in_app",
  plays: "in_app",
  downloads: "in_app",
  opens: "in_app",
  requests: "in_app",
  security: "email",
  shared: "in_app",
  announcements: "in_app",
  collection_alerts: "in_app",
  team_notes: "in_app",
};

const isKind = (k: string): k is NoticeKind => (NOTICE_KINDS as readonly string[]).includes(k);
const isChannel = (c: unknown): c is Channel => typeof c === "string" && (CHANNELS as readonly string[]).includes(c);

/** This person's choices, with the defaults filled in. */
export async function choicesFor(person: number, db: Queryable = q): Promise<Choices> {
  const rows = await db.all<{ kind: string; channel: string }>("SELECT kind, channel FROM notification_prefs WHERE user_id = ?", person);
  const out = { ...DEFAULT_CHOICES };
  for (const r of rows) if (isKind(r.kind) && isChannel(r.channel) && KIND_CHANNELS[r.kind].includes(r.channel)) out[r.kind] = r.channel;
  return out;
}

/**
 * A partial map from a caller: only known kinds, each with a channel it allows (KIND_CHANNELS); anything else makes the
 * whole map invalid (null). A fixed kind sent with its one channel is accepted and left out (nothing to store).
 */
export function readChoices(raw: unknown): Partial<Choices> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Partial<Choices> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!isKind(k) || !isChannel(v) || !KIND_CHANNELS[k].includes(v)) return null;
    if (!FIXED.includes(k)) out[k] = v;
  }
  return out;
}

/** Saves the given kinds, as the person: the database allows only their own rows and sets user_id from the session. */
export async function saveChoices(person: number, choices: Partial<Choices>) {
  const t = now();
  await asPerson(person, async () => {
    for (const [kind, channel] of Object.entries(choices))
      await q.run(
        "INSERT INTO notification_prefs (kind, channel, updated_at) VALUES (?, ?, ?) ON CONFLICT (user_id, kind) DO UPDATE SET channel = excluded.channel, updated_at = excluded.updated_at",
        kind,
        channel,
        t,
      );
    return { changes: 1 };
  });
}

import "server-only";
import { now, q } from "./db";

/** Things the account holder can do, as they read in their activity log. */
export const AUDIT_LABELS = {
  share_requested: "Asked the artist to share",
  shared: "Shared with a colleague:",
  stems_requested: "Asked for stems for",
  signed_in: "Signed in",
  deletion_requested: "Asked to delete the account",
  account_restored: "Restored the account",
  signed_out: "Signed out",
  password_reset: "Reset password",
  password_changed: "Changed password",
  signed_out_others: "Signed out other devices",
  app_token_reused: "App sign-in ended: an old sign-in token was used again",
  app_renewed_again: "app session renewed again",
  app_team_desk: "Worked on a team's desk from the app",
  two_factor_on: "Turned on two-factor sign-in",
  two_factor_off: "Turned off two-factor sign-in",
  passkey_added: "Added a passkey",
  passkey_removed: "Removed a passkey",
  google_connected: "Connected Google sign-in",
  google_disconnected: "Removed Google sign-in",
  signin_alerts_on: "Turned on sign-in alerts",
  signin_alerts_off: "Turned off sign-in alerts",
  kept: "Kept",
  passed: "Marked not for me",
  decision_cleared: "Moved back to review",
  decision_undone: "Undid decision on",
  listened: "Listened to",
  downloaded: "Downloaded",
  exported: "Exported crate",
  set_cleared: "Started a new Prepare batch",
  moved: "Moved",
  deleted_track: "Deleted",
  replied: "Replied to",
  reply_limited: "Reply not sent (reply limit reached) to",
  played_out: "Played out",
  noted: "Added a note on",
  reported: "Reported",
  blocked: "Blocked",
  unblocked: "Unblocked",
  collection_created: "Created collection",
  teammate_added: "Added a teammate to a collection",
  teammate_removed: "Removed a teammate from a collection",
  collection_activated: "Now routing to",
  collection_updated: "Edited collection",
  collection_deleted: "Deleted collection",
  link_paused: "Paused your link",
  link_resumed: "Reopened your link",
  link_rerouted: "Link moved on its own to",
  notifications_updated: "Changed notification settings",
  digest_sent: "Sent yourself a digest",
  settings_updated: "Changed name or link",
  page_updated: "Changed public page",
  cover_updated: "Changed cover photo",
  cover_removed: "Removed cover photo",
  plan_changed: "Changed plan",
  identity_submitted: "Asked to be verified",
  plan_requested: "Asked for a bigger plan",
  plan_request_withdrawn: "Withdrew a plan request",
  reply_held: "Reply waiting for approval, to",
  reply_approved: "Approved a reply to",
  reply_rejected: "Turned down a reply to",
  team_invited: "Invited to the team:",
  team_joined: "Joined the team:",
  team_removed: "Removed from the team:",
  team_left: "Left the team:",
  team_role: "Changed a role:",
  team_callouts_on: "Let a member run callouts:",
  team_callouts_off: "Stopped a member running callouts:",
  team_invite_revoked: "Cancelled an invite to",
  reply_approval_set: "Changed reply approval:",
} as const;
export type AuditAction = keyof typeof AUDIT_LABELS;

/** Entries about the team itself. A teammate reads what happened and when: no name, address or role. */
const TEAM_ACTIONS: ReadonlySet<AuditAction> = new Set([
  "team_invited", "team_joined", "team_removed", "team_left", "team_role", "team_callouts_on", "team_callouts_off", "team_invite_revoked",
]);

/**
 * What a teammate reads when an entry's detail is left out, as whole sentences (Design, approved by the owner, 22 Dec).
 * With two lines, the second is for several tracks changed at once.
 */
const WITHOUT_DETAIL: Partial<Record<AuditAction, string | readonly [one: string, many: (n: number) => string]>> = {
  team_invited: "Invited someone to the team",
  team_joined: "Someone joined the team",
  team_removed: "Removed someone from the team",
  team_left: "Someone left the team",
  collection_activated: "Changed where new tracks go",
  link_rerouted: "Link moved on its own",
  shared: "Changed a share link",
  kept: ["Kept a track", (n) => `Kept ${n} tracks`],
  passed: ["Marked a track not for me", (n) => `Marked ${n} tracks not for me`],
  decision_cleared: ["Moved a track back to review", (n) => `Moved ${n} tracks back to review`],
  moved: ["Moved a track", (n) => `Moved ${n} tracks`],
  deleted_track: ["Deleted a track", (n) => `Deleted ${n} tracks`],
  decision_undone: "Undid a decision",
  listened: "Listened to a track",
  downloaded: "Downloaded a track",
  played_out: "Played out a track",
  reported: "Reported a track",
  stems_requested: "Asked for stems",
};

/**
 * What an entry says happened, on the website and in the app. `detail` null: left out for a teammate (recentAudit), so
 * the line stands on its own, with `count` tracks when there were several. Empty: the label loses its last colon.
 */
export function auditWhat({ action, detail, count }: { action: AuditAction; detail: string | null; count?: number }) {
  const label: string = AUDIT_LABELS[action] ?? action;
  if (detail) return label;
  const line = detail === null ? WITHOUT_DETAIL[action] : undefined;
  if (typeof line === "string") return line;
  if (line) return count === undefined || count === 1 ? line[0] : line[1](count);
  return action === "team_invite_revoked" ? "Cancelled an invite" : label.replace(/:$/, "");
}

/** `actor_name`: on a team desk, the teammate who did it (null when it was the account holder). */
/** `actor_id`: who did it (the account itself when null), for telling the viewer their own entries; never sent out. */
/** `detail`: null when the entry shows a teammate only what was done (recentAudit); `count`: how many tracks that was. */
/** `unnamed`: an entry about the team, for a teammate: nobody is named beside it, the account holder included. */
export type AuditRow = { id: number; action: AuditAction; detail: string | null; track_id: number | null; created_at: number; actor_name: string | null; actor_id: number | null; count?: number; unnamed?: true };

/** Records one thing the account holder did. Never throws: the audit trail must not break the action. */
export async function audit(userId: number, action: AuditAction, detail = "", trackId: number | null = null) {
  try {
    await q.run(
      "INSERT INTO account_log (user_id, action, detail, track_id, created_at, actor_id) VALUES (?,?,?,?,?,?)",
      userId, action, detail.slice(0, 300), trackId, now(), await actorOn(userId),
    );
  } catch (e) {
    console.error("[audit] failed to record", action, e);
  }
}

/** The account holder's own business (how they sign in, their plan, their alerts): never shown to teammates. */
export const PERSONAL_ACTIONS: readonly AuditAction[] = [
  "signed_in", "signed_out", "password_reset", "password_changed", "signed_out_others", "two_factor_on", "two_factor_off",
  "google_connected", "google_disconnected", "signin_alerts_on", "signin_alerts_off", "plan_changed", "plan_requested",
  "plan_request_withdrawn", "identity_submitted", "notifications_updated", "digest_sent",
  "app_token_reused", "app_renewed_again", "app_team_desk", "deletion_requested", "account_restored", "passkey_added", "passkey_removed",
];

/** Invites to the team: for the people who run the desk, like the Team page's list of them. */
const INVITE_ACTIONS: readonly AuditAction[] = ["team_invited", "team_invite_revoked"];

/** Entries whose detail is only a sender's display name. */
const SENDER_NAME_DETAIL: ReadonlySet<AuditAction> = new Set(["blocked", "unblocked", "noted", "replied", "reply_held", "reply_limited", "reply_approved", "reply_rejected"]);

/** Entries a teammate always reads without their detail, even beside a track. */
const NEVER_DETAILED: ReadonlySet<AuditAction> = new Set([...TEAM_ACTIONS, "collection_activated", "link_rerouted", "reply_approval_set", "shared"]);

/** How many tracks an entry for several says it was ("batch · 4 tracks to …"). Only the number is taken, never the folder. */
const tracksIn = (detail: string) => {
  const n = /^(?:batch|release) · (\d{1,6}) tracks?\b/.exec(detail)?.[1];
  return n === undefined ? undefined : Number(n);
};

/** An entry as a teammate reads it: the detail only when it is a track's or a sender's name, and nobody beside a team entry. */
function forTeammate(r: AuditRow): AuditRow {
  const shown = !NEVER_DETAILED.has(r.action) && (r.track_id !== null || SENDER_NAME_DETAIL.has(r.action));
  const row = shown && r.detail ? r : { ...r, detail: null, count: tracksIn(r.detail ?? "") };
  return TEAM_ACTIONS.has(r.action) ? { ...row, actor_name: null, actor_id: null, unnamed: true } : row;
}

/**
 * The account's log, newest first, each teammate's actions with their name. `teammate`: someone on the team looking at
 * the desk, who sees what was done on it but not the holder's personal entries. They get an entry's detail when it names
 * a track or a sender; the rest (team, settings, callouts) shows as the action alone, and a team entry names nobody. `runsDesk`: an A&R / Admin, who
 * also gets the entries about invites; without it a teammate doesn't. The website and the app share this.
 */
export async function recentAudit(userId: number, limit = 50, { teammate = false, runsDesk = false, offset = 0 } = {}): Promise<AuditRow[]> {
  const hidden = teammate ? [...PERSONAL_ACTIONS, ...(runsDesk ? [] : INVITE_ACTIONS)] : [];
  const rows = await q.all<AuditRow>(
    `SELECT l.id, l.action, l.detail, l.track_id, l.created_at, a.name AS actor_name, l.actor_id FROM account_log l LEFT JOIN users a ON a.id = l.actor_id AND l.actor_id <> l.user_id
     WHERE l.user_id = ? ${hidden.length ? `AND l.action NOT IN (${hidden.map(() => "?").join(",")})` : ""} ORDER BY l.created_at DESC, l.id DESC LIMIT ? OFFSET ?`,
    userId,
    ...hidden,
    limit,
    offset,
  );
  return teammate ? rows.map(forTeammate) : rows;
}

export const trackLabel = (t: { artist: string; title: string }) => `${t.artist} – ${t.title}`;

/**
 * The admin viewing this account right now (ops "View as"), or null. Every activity record written while viewing names
 * the admin, never the customer (Safety audit M1): account_log, events, listens and feedback. Null outside a request.
 */
export async function viewingAdminFor(userId: number): Promise<number | null> {
  try {
    const { viewingAs } = await import("./auth");
    const view = await viewingAs();
    return view && view.userId === userId ? view.adminId : null;
  } catch (e) {
    // Outside a request (jobs, scripts, tests) there's no viewer. On the live site anything else is a fault worth seeing
    // in the logs, not a quiet "nobody".
    if (process.env.NODE_ENV === "production" && !/outside a request scope/i.test(String((e as Error)?.message ?? e)))
      console.error("[audit] couldn't tell whether an admin is viewing", e);
    return null;
  }
}

/**
 * Who did it: the admin viewing the account (ops "View as"), else on a team desk the teammate (so the log reads
 * "Ama kept…"); null on your own desk or outside a request.
 */
async function actorOn(userId: number) {
  try {
    const admin = await viewingAdminFor(userId);
    if (admin) return admin;
    // An app request on a team desk names the person in its own sign-in (src/lib/app-desk.ts).
    const fromApp = await (await import("./app-desk")).appActorOn(userId);
    if (fromApp) return fromApp;
    const { currentUser } = await import("./auth");
    const u = await currentUser();
    return u && u.id === userId && u.actor_id !== u.id ? u.actor_id : null;
  } catch {
    return null;
  }
}

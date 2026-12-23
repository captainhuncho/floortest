/**
 * Build check for team desks: every dashboard server action, and every API route that works on the signed-in desk,
 * states who may call it and calls the matching guard. Both can be called directly (without the button), so a missing
 * check would let a Member do an Owner's thing. A new one fails this check until it's added below on purpose.
 * Run: tsx scripts/check-desk-roles.ts (part of `npm run check:perms`).
 *
 *   owner   requireRole("owner"): account security, billing, plan (only on your own desk)
 *   own     requireOwnAccount(): deleting the account, owner of your own desk, before the Terms tick too (owner, 15 Nov)
 *   admin   requireRole("admin"): links, routing, team tools, deleting, blocking
 *   callouts requireCallouts(): owner, A&R / Admin, or a Member an admin ticked (owner, 16 Nov)
 *   member  requireUser(): anyone working the desk (review, notes, replies, comments)
 *   lib     requireUser(), with the role checked inside src/lib/account-members.ts (tested in tests/account-teams.test.ts)
 *   person  requirePerson(): the signed-in person, whatever desk they're on
 *   public  no sign-in (a cookie preference, or a private receipt link)
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

type Need = "owner" | "own" | "admin" | "callouts" | "member" | "lib" | "person" | "public";
const ROLES: Record<string, Record<string, Need>> = {
  "account-team.ts": { inviteTeammate: "lib", cancelTeamInvite: "lib", removeTeammate: "lib", changeTeamRole: "lib", setTeammateCallouts: "lib", saveReplyApproval: "lib", answerHeldReply: "lib", switchDesk: "person", joinTeam: "person" },
  "batch.ts": { batchTracks: "member" }, // deleting in a batch is refused to members inside the action
  "report.ts": { reportTrack: "member" }, // blocking in the same step is refused to members inside the action
  "collections.ts": { createCollection: "callouts", setActiveCollection: "admin", updateCollection: "callouts", deleteCollection: "admin" },
  "desk.ts": { canPreviewOriginal: "owner", sendFeedback: "member", closeFeedbackAsk: "member", dismissOnboarding: "admin", markTourSeen: "person", dismissNotice: "person", markLinkShared: "person", lookupReceiver: "member", markNotificationsRead: "member", quickSearch: "member", pauseLink: "admin", resumeLink: "admin" },
  "folders.ts": { createFolder: "admin", renameFolder: "admin", deleteFolder: "admin", fileCallout: "admin", fileProject: "admin" },
  "music.ts": { renameMusic: "admin", deleteMusic: "admin", moveMusic: "admin", createProject: "admin", renameProject: "admin", deleteProject: "admin", moveToProjects: "admin", moveAllToProjects: "admin", moveManyToProjects: "admin", addMusicTo: "member" }, // board #406: anyone on the desk adds a Projects track to the queue or Prepare
  "links.ts": { createShareLink: "admin", resetShareLink: "admin", revokeShareLink: "admin", addLinkRecipients: "admin", removeLinkRecipient: "admin", answerLinkRequest: "admin", setLinkRequests: "admin" },
  "review.ts": {
    decideTrack: "member", clearDecision: "member", undoDecision: "member", moveTrack: "member", deleteTrack: "admin", clearKept: "admin", playedOut: "member", playerTrackState: "member", playedOutBatch: "admin", skipPlayedOutPrompt: "admin",
    getReplyTemplates: "member", saveReplyTemplate: "member", deleteReplyTemplate: "member", addNote: "member", replyToSender: "member", askForStems: "member",
    savePrep: "member", blockSender: "admin", decideRelease: "member", decideFolder: "member",
  },
  "security.ts": { changePassword: "owner", signOutOtherDevices: "owner", signOutAllMyDevices: "owner", signOutDevice: "owner", startTwoFactor: "owner", confirmTwoFactor: "owner", disableTwoFactor: "owner", setSigninAlerts: "owner", disconnectGoogle: "owner" },
  "passkeys.ts": { startAddPasskey: "owner", finishAddPasskey: "owner", deletePasskey: "owner" },
  "settings.ts": {
    updateNotifications: "owner", updateNoticeKinds: "member", sendDigestNow: "owner", updateSettings: "owner", updatePublicPage: "admin", setPlan: "owner", confirmBetaUpgrade: "owner",
    identityCode: "owner", submitIdentity: "owner", deleteAccount: "own", changeMyEmail: "owner", cancelMyEmailChange: "owner", setTheme: "public",
    requestPlan: "owner", withdrawPlanRequest: "owner", setRerouteClosed: "admin",
  },
  "team.ts": { commentOnTrack: "member", deleteComment: "member", shortlistTrack: "member" },
  "track-windows.ts": { trackComments: "member", trackStems: "member" }, // reads for the Review Queue's windows, with the review page's own checks
  "notes.ts": { teamNotesFor: "member", addTeamNote: "member", deleteTeamNote: "member" }, // who may delete is checked in src/lib/team-notes.ts
};
const GUARD: Record<Need, string | null> = {
  owner: 'requireRole("owner")',
  own: "requireOwnAccount()",
  admin: 'requireRole("admin")',
  callouts: "requireCallouts()",
  member: "requireUser()",
  lib: "requireUser()",
  person: "requirePerson()",
  public: null,
};

const dir = join(__dirname, "../src/app/dashboard/actions");
const problems: string[] = [];
// requireOwnAccount skips the Terms tick (owner, 15 Nov), so only deleteAccount may call it.
{
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
  for (const f of walk(join(__dirname, "../src"))) {
    if (f.endsWith(join("lib", "auth.ts"))) continue;
    for (const part of readFileSync(f, "utf8").split(/^(?=export async function )/m)) {
      if (!part.includes("requireOwnAccount(")) continue;
      if (!(f.endsWith(join("actions", "settings.ts")) && part.startsWith("export async function deleteAccount("))) problems.push(`${f}: only deleteAccount may call requireOwnAccount (it skips the Terms tick)`);
    }
  }
}
for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
  const parts = readFileSync(join(dir, file), "utf8").split(/^(?=export async function )/m);
  const listed = ROLES[file] ?? {};
  const seen = new Set<string>();
  for (const part of parts) {
    const name = part.match(/^export async function (\w+)/)?.[1];
    if (!name) continue;
    seen.add(name);
    const need = listed[name];
    if (!need) {
      problems.push(`${file}: ${name} isn't in ROLES (scripts/check-desk-roles.ts): decide who may call it`);
      continue;
    }
    const guard = GUARD[need];
    if (guard && !part.includes(guard)) problems.push(`${file}: ${name} is "${need}" so it must call ${guard}`);
    if ((need === "member" || need === "lib") && part.includes("requireRole(")) problems.push(`${file}: ${name} is "${need}" but calls requireRole: update ROLES`);
  }
  for (const name of Object.keys(listed)) if (!seen.has(name)) problems.push(`ROLES: ${file} ${name} isn't an action any more`);
}

/**
 * API routes on the signed-in desk (`currentUser()`, or `currentDeskForChange()` for changes). "admin" handlers must
 * refuse Members themselves: `!atLeast(user.role, "admin")` or `role === "member"`. "member" and "public" need nothing
 * more. Only GET (and HEAD) may read the desk with `currentUser()`: anything that changes something, and any helper
 * outside a handler, uses `currentDeskForChange()`, which refuses a team desk the person lost (409) instead of
 * quietly working on their own desk.
 */
const ROUTES: Record<string, Record<string, "admin" | "callouts" | "member" | "public">> = {
  "callout-card/[id]": { GET: "member", POST: "member" }, // stricter inside: the account owner only (POST adds a note, same checks)
  "collection-art/[id]": { GET: "member", POST: "callouts", DELETE: "callouts" }, // like updateCollection: refuses unticked Members
  "collections/[id]/upload": { POST: "admin" },
  "collections/[id]/upload/complete": { POST: "admin" },
  "cover": { POST: "admin", DELETE: "admin" }, // part of the public page (updatePublicPage)
  "export": { GET: "member" },
  "folder-art/[kind]/[id]": { GET: "member", POST: "admin", DELETE: "admin" }, // like renaming or deleting the project or folder
  "music/[id]/audio": { GET: "member" },
  "music/upload": { POST: "admin" },
  "music/upload/complete": { POST: "admin" },
  "offline/list": { GET: "member" },
  "pulse": { GET: "member" },
  "submit/[handle]": { POST: "member" }, // sending as the account is refused to members inside
  "track-art/[ref]": { GET: "public", POST: "public" }, // the sender's receipt token
  "tracks/[id]/analysis": { POST: "member" },
  "tracks/[id]/audio": { GET: "member" },
  "tracks/[id]/download": { GET: "member" },
  "tracks/[id]/listened": { POST: "member" },
  "tracks/[id]/stems/[stemId]": { GET: "member" },
  "tracks/[id]/stems/zip": { GET: "member" },
};
const REFUSES_MEMBERS = /!atLeast\(\w+\.role, "admin"\)|\.role === "member"/;
const api = join(__dirname, "../src/app/api");
const routeFiles = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? routeFiles(join(d, e.name)) : e.name === "route.ts" ? [join(d, e.name)] : []));
const seenRoutes = new Set<string>();
for (const path of routeFiles(api)) {
  const src = readFileSync(path, "utf8");
  if (!/\b(currentUser|currentDeskForChange)\(/.test(src)) continue;
  const route = path.slice(api.length + 1, -"/route.ts".length);
  seenRoutes.add(route);
  const listed = ROUTES[route];
  if (!listed) {
    problems.push(`api/${route}: uses the signed-in desk but isn't in ROUTES (scripts/check-desk-roles.ts): decide who may call it`);
    continue;
  }
  for (const part of src.split(/^(?=export async function )/m)) {
    const method = part.match(/^export async function (GET|HEAD|POST|PUT|PATCH|DELETE)\b/)?.[1];
    if (method !== "GET" && method !== "HEAD" && /\bcurrentUser\(/.test(part))
      problems.push(`api/${route}: ${method ?? "a helper"} changes the desk with currentUser(): use currentDeskForChange() (refuses a lost team desk)`);
    if (!method) continue;
    const need = listed[method];
    if (!need) problems.push(`api/${route}: ${method} isn't in ROUTES: decide who may call it`);
    else if (need === "callouts" && !/canRunCallouts\(/.test(src)) problems.push(`api/${route}: ${method} is "callouts" so the route must check canRunCallouts()`);
    else if (need === "admin" && !REFUSES_MEMBERS.test(part)) problems.push(`api/${route}: ${method} is "admin" so it must refuse Members (!atLeast(user.role, "admin"))`);
  }
}
for (const route of Object.keys(ROUTES)) if (!seenRoutes.has(route)) problems.push(`ROUTES: api/${route} doesn't use the signed-in desk any more`);

if (problems.length) {
  console.error("Desk role check failed:\n" + problems.map((p) => `  ${p}`).join("\n"));
  process.exit(1);
}
console.log("Desk role check: every dashboard action and desk API route names who may call it and checks it.");

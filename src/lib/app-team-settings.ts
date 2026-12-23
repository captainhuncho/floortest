import "server-only";
import {
  atLeast,
  inviteToTeam,
  ownerNeedsTwoStep,
  removeFromTeam,
  revokeInvite,
  setMemberCallouts,
  setTeamRole,
  teamOf,
  teamsOn,
  TeamError,
  TWO_STEP_TO_MANAGE,
} from "./account-members";
import { fail, json } from "./api-v1";
import { appStepUp } from "./app-security";
import { audit } from "./audit";
import { now, q, type User } from "./db";
import { allow } from "./ratelimit";
import { rateKey } from "./app-desk";
import { mailTeamInvite } from "./team-invite-mail";

/**
 * The app's Team screen, Phase A (board #534, spec `team-settings-spec-v2.md` §3; routes `team-routes-v1.md`): read the
 * team, invite, cancel an invite, change a role, let a Member run callouts, remove someone or leave. Every change goes
 * through the website's own function in account-members.ts, with the website's words and account-log lines, so the two
 * can't disagree on who may do what. Raising a role and removing someone else first pass the account step-up
 * (password and two-step code; Safety, 10 Dec). Teams off answers 404, as if none of this existed. Passwords and codes
 * are never logged or echoed.
 */

const HOUR = 3_600_000;
const NOT_FOUND = "Not found";
const INVITE_GONE = "That invite isn't waiting any more.";
const tooMany = (message = "Too many tries. Try again shortly.", wait = 3600) => {
  const r = fail(message, 429);
  r.headers.set("Retry-After", String(wait));
  return r;
};

/** A refusal from account-members.ts as the app's answer: role and two-step refusals are 403, a missing row 404. */
function refused(e: unknown, gone = NOT_FOUND): Response {
  if (!(e instanceof TeamError)) throw e;
  if (e.message === NOT_FOUND) return fail(gone, 404);
  if (e.message.startsWith("Teams aren't")) return fail(NOT_FOUND, 404);
  // The website's daily invite limit waits up to a day: its own words and a day's Retry-After.
  if (e.message.startsWith("Too many invites")) return tooMany(e.message, 86_400);
  if (e.message.startsWith("Too many")) return tooMany();
  if (e.message === TWO_STEP_TO_MANAGE || e.message.startsWith("Only ")) return fail(e.message, 403);
  return fail(e.message, 400);
}

/** Teams on for this desk, and the per-person change limit (failed step-ups count too: Safety, 11 Dec). */
async function changeGate(u: User): Promise<Response | null> {
  if (!(await teamsOn(u.id))) return fail(NOT_FOUND, 404);
  if (!(await allow("app_team_change", rateKey(u), 120, HOUR))) return tooMany();
  return null;
}

const id = (raw: string) => (/^[1-9]\d{0,15}$/.test(raw) ? Number(raw) : null);
const mayManage = (u: User) => atLeast(u.role, "admin") && !ownerNeedsTwoStep(u);

type Row = { id: number; user_id: number; name: string; email: string; role: "admin" | "member"; callouts: boolean; twofa: number | null; created_at: number; paused: boolean };
/** `runsDesk`: the owner or an A&R / Admin is asking. A Member gets an email and two-step only on their own row. */
const member = (m: Row, actor: number, runsDesk: boolean) => ({
  id: m.id,
  name: m.name,
  email: runsDesk || m.user_id === actor ? m.email : "",
  role: m.role,
  joinedAt: Number(m.created_at),
  paused: m.paused,
  runsCallouts: m.role === "member" && !!m.callouts,
  // Shown only for an A&R / Admin, the one role it changes (works as a Member until it's on), as the website does.
  twoStep: m.role === "admin" && (runsDesk || m.user_id === actor) ? !!m.twofa : null,
  you: m.user_id === actor,
});

/**
 * GET /api/v1/team: what the website's Team page shows this person, for the desk the request works on. A Member gets
 * people by name and role: no other email (an empty string), no invites (an empty list), and seats counted for people only.
 */
export async function readTeam(u: User): Promise<Response> {
  if (!(await teamsOn(u.id))) return fail(NOT_FOUND, 404);
  if (!(await allow("app_team_read", rateKey(u), 600, HOUR))) return tooMany();
  const team = await teamOf(u.id);
  // Not `canManage`: an owner without two-step sign-in can't change the team yet, but it is still theirs to see.
  const runsDesk = atLeast(u.role, "admin");
  const invites = runsDesk ? team.invites : [];
  const me = await q.get<{ totp_enabled_at: number | null }>("SELECT totp_enabled_at FROM users WHERE id = ?", u.actor_id);
  return json({
    role: u.role,
    twoStep: !!me?.totp_enabled_at,
    canManage: mayManage(u),
    seats: team.seats,
    // A Member's is the people they can see. `team.used` is counted apart from the lists and has waiting invites in it.
    used: runsDesk ? team.used : 1 + team.members.length,
    owner: { name: team.owner.name, email: runsDesk ? team.owner.email : "" },
    members: team.members.map((m) => member(m, u.actor_id, runsDesk)),
    invites: invites.map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: Number(i.expires_at) })),
  });
}

async function memberRow(u: User, memberId: number): Promise<Row | undefined> {
  return (await teamOf(u.id)).members.find((m) => m.id === memberId);
}

/** POST /api/v1/team/invites { email, role }: the website's invite and its email. */
export async function invite(u: User, b: Record<string, unknown>): Promise<Response> {
  const gate = await changeGate(u);
  if (gate) return gate;
  const role = b.role === "admin" ? "admin" : b.role === "member" ? "member" : null;
  if (!role || typeof b.email !== "string") return fail("Enter a valid email.", 400);
  try {
    const { secret, email } = await inviteToTeam(u, b.email, role);
    const i = await q.get<{ id: number; email: string; role: "admin" | "member"; expires_at: number }>(
      "SELECT id, email, role, expires_at FROM account_invites WHERE account_id = ? AND lower(email) = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY id DESC LIMIT 1",
      u.id, email, now(),
    );
    try {
      await mailTeamInvite(u, secret, email, role);
    } catch (e) {
      // No email, no invite: take it back so the seat is free again, and say so plainly (Safety, 11 Dec). The log
      // names the desk only: never the address or the link.
      console.error(`team invite email failed for desk ${u.id}: ${e instanceof Error ? e.name : "error"}`);
      if (i) await q.run("UPDATE account_invites SET revoked_at = ? WHERE id = ? AND account_id = ?", now(), i.id, u.id);
      return fail("Couldn't send the invite email. No invite was sent. Try again.", 502);
    }
    await audit(u.id, "team_invited", `${email} (${role})`);
    if (!i) return fail("The invite was sent but couldn't be shown. Pull down to see where it stands.", 500);
    return json({ invite: { id: i.id, email: i.email, role: i.role, expiresAt: Number(i.expires_at) } }, 201);
  } catch (e) {
    return refused(e);
  }
}

/** DELETE /api/v1/team/invites/:id. */
export async function cancelInvite(u: User, raw: string): Promise<Response> {
  const gate = await changeGate(u);
  if (gate) return gate;
  const inviteId = id(raw);
  if (!inviteId) return fail(INVITE_GONE, 404);
  try {
    await revokeInvite(u, inviteId);
    await audit(u.id, "team_invite_revoked", `invite ${inviteId}`);
    return json({ ok: true });
  } catch (e) {
    return refused(e, INVITE_GONE);
  }
}

/** PATCH /api/v1/team/members/:id { role } or { runsCallouts }: one change a call. Raising to A&R / Admin steps up. */
export async function changeMember(u: User, raw: string, b: Record<string, unknown>): Promise<Response> {
  const gate = await changeGate(u);
  if (gate) return gate;
  const memberId = id(raw);
  const role = b.role === "admin" || b.role === "member" ? b.role : undefined;
  const callouts = typeof b.runsCallouts === "boolean" ? b.runsCallouts : undefined;
  if ((role === undefined) === (callouts === undefined)) return fail("Change one thing at a time.", 400);
  // Another desk's id, a gone one and a malformed one: one answer.
  const m = memberId ? await memberRow(u, memberId) : undefined;
  if (!m) return fail(NOT_FOUND, 404);
  try {
    if (role !== undefined) {
      if (u.role !== "owner") throw new TeamError("Only the owner can change roles.");
      if (ownerNeedsTwoStep(u)) throw new TeamError(TWO_STEP_TO_MANAGE);
      if (role === "admin" && m.role !== "admin") {
        const denied = await appStepUp(u.actor_id, b);
        if (denied) return denied;
      }
      await setTeamRole(u, m.id, role);
      await audit(u.id, "team_role", `member ${m.id} → ${role}`);
    } else {
      const who = await setMemberCallouts(u, m.id, callouts === true);
      if (who.changed) await audit(u.id, callouts ? "team_callouts_on" : "team_callouts_off", `${who.name} (user ${who.user_id})`);
    }
  } catch (e) {
    return refused(e);
  }
  const after = await memberRow(u, m.id);
  return after ? json({ member: member(after, u.actor_id, atLeast(u.role, "admin")) }) : fail(NOT_FOUND, 404);
}

/** DELETE /api/v1/team/members/:id: removing someone else steps up; your own membership is leaving, no step-up. */
export async function removeMember(u: User, raw: string, b: Record<string, unknown>): Promise<Response> {
  const gate = await changeGate(u);
  if (gate) return gate;
  const memberId = id(raw);
  const m = memberId ? await memberRow(u, memberId) : undefined;
  if (!m) return fail(NOT_FOUND, 404);
  const self = m.user_id === u.actor_id;
  try {
    if (!self) {
      // The website's rules first, so a refusal never spends a step-up try.
      if (ownerNeedsTwoStep(u)) throw new TeamError(TWO_STEP_TO_MANAGE);
      if (!atLeast(u.role, "admin")) throw new TeamError("Only the owner or an A&R / Admin can remove people.");
      if (m.role === "admin" && u.role !== "owner") throw new TeamError("Only the owner can remove an A&R / Admin.");
      const denied = await appStepUp(u.actor_id, b);
      if (denied) return denied;
    }
    await removeFromTeam(u, m.id);
    await audit(u.id, self ? "team_left" : "team_removed", m.email);
    return json({ ok: true, left: self });
  } catch (e) {
    return refused(e);
  }
}

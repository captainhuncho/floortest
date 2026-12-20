"use server";

/** Account teams: invite, remove, roles, reply approval, switching desks, and accepting an invite. */
import { redirect } from "next/navigation";
import { requirePerson, requireUser, setDesk } from "@/lib/auth";
import { audit } from "@/lib/audit";
import {
  setMemberCallouts,
  acceptInvite,
  decideHeld,
  inviteToTeam,
  removeFromTeam,
  revokeInvite,
  roleOn,
  setReplyApproval,
  setTeamRole,
  TeamError,
} from "@/lib/account-members";
import { cleanLines } from "@/lib/clean-text";
import { q } from "@/lib/db";
import { ownedSender, ownedTrack } from "@/lib/desk";
import { mailTeamInvite } from "@/lib/team-invite-mail";
import { reply } from "@/lib/review";
import { done } from "./common";

export type TeamState = { ok?: string; error?: string } | null;
const fail = (e: unknown): TeamState => ({ error: e instanceof TeamError ? e.message : "Couldn't save that. Nothing changed. Try again." });

export async function inviteTeammate(_prev: TeamState, form: FormData): Promise<TeamState> {
  const u = await requireUser();
  try {
    const role = form.get("role") === "admin" ? "admin" : "member";
    const { secret, email } = await inviteToTeam(u, String(form.get("email") || ""), role);
    await mailTeamInvite(u, secret, email, role);
    await audit(u.id, "team_invited", `${email} (${role})`);
    done();
    return { ok: `Invite sent to ${email}.` };
  } catch (e) {
    return fail(e);
  }
}

/** A refused or already-gone invite says so on the page, and only a real cancel goes in the account log (Batch C, 28 Oct). */
export async function cancelTeamInvite(inviteId: number): Promise<TeamState> {
  const u = await requireUser();
  try {
    await revokeInvite(u, inviteId);
    await audit(u.id, "team_invite_revoked", `invite ${inviteId}`);
    done();
    return { ok: "Invite cancelled." };
  } catch (e) {
    return fail(e);
  }
}

/** Owners remove anyone, admins remove members, anyone can remove themselves (leave). */
export async function removeTeammate(memberId: number) {
  const u = await requireUser();
  const m = await removeFromTeam(u, memberId).catch(() => null);
  if (!m) return;
  const who = await q.get<{ email: string }>("SELECT email FROM users WHERE id = ?", m.user_id);
  if (m.user_id === u.actor_id) {
    await audit(u.id, "team_left", who?.email ?? "");
    await setDesk(null);
    redirect("/dashboard/floor");
  }
  await audit(u.id, "team_removed", who?.email ?? "");
  done();
}

export async function changeTeamRole(memberId: number, role: "admin" | "member"): Promise<TeamState> {
  const u = await requireUser();
  try {
    await setTeamRole(u, memberId, role === "admin" ? "admin" : "member");
    await audit(u.id, "team_role", `member ${memberId} → ${role}`);
    done();
    return { ok: "Saved." };
  } catch (e) {
    return fail(e);
  }
}

export async function setTeammateCallouts(memberId: number, on: boolean): Promise<TeamState> {
  const u = await requireUser();
  try {
    const who = await setMemberCallouts(u, Number(memberId), on === true);
    // Named by person, not by the membership row, so the line stays readable after a removal or a new invite. Logged only
    // when the tick actually changed, so a double click leaves one line.
    if (who.changed) await audit(u.id, on === true ? "team_callouts_on" : "team_callouts_off", `${who.name} (user ${who.user_id})`);
    done();
    return { ok: "Saved." };
  } catch (e) {
    return fail(e);
  }
}

export async function saveReplyApproval(_prev: TeamState, form: FormData): Promise<TeamState> {
  const u = await requireUser();
  try {
    const on = form.get("approval") === "on";
    await setReplyApproval(u, on, Number(form.get("approver")) || u.id);
    await audit(u.id, "reply_approval_set", on ? "on" : "off");
    done();
    return { ok: "Saved." };
  } catch (e) {
    return fail(e);
  }
}

/**
 * The approver (or the owner or an A&R / Admin) sends a held reply, edited if they like, or turns it down. An emptied one
 * is never sent: it stays waiting.
 */
export async function answerHeldReply(heldId: number, send: boolean, form: FormData) {
  const u = await requireUser();
  // Read and cleaned before the reply is marked sent, so nothing about the text can fail after that.
  const edited = cleanLines(form.get("body"), 4000);
  if (send && !edited) return done();
  const h = await decideHeld(u, heldId, send ? "sent" : "rejected").catch(() => undefined);
  if (!h) return done();
  const s = await ownedSender(u, h.sender_id);
  if (send && s) {
    const t = h.track_id ? await ownedTrack(u, h.track_id) : undefined;
    await reply(u, s, t, edited);
  }
  await audit(u.id, send ? "reply_approved" : "reply_rejected", s?.name ?? "", h.track_id);
  done();
}

/** Switch to your own desk (null) or a team desk you're on. */
export async function switchDesk(accountId: number | null) {
  const me = await requirePerson();
  if (accountId && accountId !== me.id && !(await roleOn(accountId, me.id))) return;
  await setDesk(accountId && accountId !== me.id ? accountId : null);
  redirect("/dashboard/floor");
}

/** Accept an invite as the signed-in person, then open the team's desk. */
export async function joinTeam(secret: string): Promise<TeamState> {
  const me = await requirePerson();
  try {
    const inv = await acceptInvite(secret, me);
    await audit(inv.account_id, "team_joined", me.email);
    await setDesk(inv.account_id);
  } catch (e) {
    return fail(e);
  }
  redirect("/dashboard/floor");
}

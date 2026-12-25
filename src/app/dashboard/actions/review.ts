"use server";

/** Reviewing tracks: decisions, undo, moving, deleting, played out, notes, replies, stems, sharing, set prep and blocking. */
import { cleanLines } from "@/lib/clean-text";
import { isProjectCopy, NO_REPLY_FROM_PROJECTS } from "@/lib/project-track-actions";
import { redirect } from "next/navigation";
import { trackUse } from "@/lib/usage";
import { clearKeptTracks, sendReply, type ReplyResult } from "@/lib/prepare-actions";
import { requireUser, requireRole, viewingAs } from "@/lib/auth";
import { ownedSender, ownedTrack, playerTrackState as trackStateFor } from "@/lib/desk";
import { clearDecision as clearTrackDecision, decide, decisionLocked, deleteTrack as removeTrack, markPlayedOut, setBlocked, undoDecision as restoreDecision } from "@/lib/review";
import { asPerson, asSystem, isDecision, logEvent, q, type Decision } from "@/lib/db";
import { audit, trackLabel } from "@/lib/audit";
import { requestStems } from "@/lib/stems";
import { parseCues } from "@/lib/cues";
import { templatesOf } from "@/lib/reply-templates";
import { done, ownCollection } from "./common";
import { canMarkPlayedOut, closePlayedOutPrompt, markableOnPrepare, playedOutPicks, playedOutPrompt } from "@/lib/played-out-prompt";

export type UndoToken = { trackId: number; prev: { decision: Decision | null; decided_at: number | null }; eventId: number };

export async function decideTrack(trackId: number, decision: Decision): Promise<UndoToken | null> {
  const u = await requireUser();
  if (!isDecision(decision)) return null;
  const t = await ownedTrack(u, trackId);
  if (!t) return null;
  // An owner's or admin's call stands against a member: refresh so the desk shows it as it is.
  if (decisionLocked(u, t)) return done(), null;
  await trackUse(u.id, "decide");
  // The change itself runs under the per-person rules (B8); usage and the audit log stay the app's own.
  const r = await asPerson(u.actor_id, () => decide(u, t, decision));
  if (!r) return done(), null; // an owner's or admin's call landed since the page loaded
  await audit(u.id, decision, trackLabel(t), t.id);
  done();
  return { trackId, ...r };
}

/** Back to Needs review. Used when a receiver toggles off Keep or Not for me. False when nothing changed: the track is gone, or an owner's or admin's call stands against a member. */
export async function clearDecision(trackId: number): Promise<boolean> {
  const u = await requireUser();
  const t = await ownedTrack(u, trackId);
  if (!t || decisionLocked(u, t)) return done(), false;
  if (!(await asPerson(u.actor_id, () => clearTrackDecision(u, t)))) return done(), false;
  await audit(u.id, "decision_cleared", trackLabel(t), t.id);
  done();
  return true;
}

/** False when nothing changed: the track is gone, or someone else has answered it since. */
export async function undoDecision(token: UndoToken): Promise<boolean> {
  const u = await requireUser();
  const t = await ownedTrack(u, Number(token?.trackId));
  if (!t || decisionLocked(u, t)) return done(), false;
  if (!(await asPerson(u.actor_id, () => restoreDecision(u, t, token.prev ?? {}, Number(token.eventId))))) return done(), false;
  await audit(u.id, "decision_undone", trackLabel(t), t.id);
  done();
  return true;
}

/** Moves a track to another callout. False when the track or the callout is gone. */
export async function moveTrack(trackId: number, form: FormData): Promise<boolean> {
  const u = await requireUser();
  const t = await ownedTrack(u, trackId);
  const target = await asPerson(u.actor_id, () => ownCollection(u.id, Number(form.get("collection"))));
  if (!t || !target) return false;
  if (t.collection_id === target.id) return true;
  // The move and its activity line, together or not at all, as the person (B8), as the batch move does.
  await asPerson(u.actor_id, () =>
    q.tx(async (db) => {
      await db.run("UPDATE tracks SET collection_id = ? WHERE id = ? AND user_id = ?", target.id, t.id, u.id);
      await logEvent({ user_id: u.id, actor_id: u.actor_id, sender_id: t.sender_id, track_id: t.id, type: "moved", detail: `to ${target.name}` }, db);
    }),
  );
  await audit(u.id, "moved", `${trackLabel(t)} to ${target.name}`, t.id);
  done();
  return true;
}

export async function deleteTrack(trackId: number, back: string) {
  const u = await requireRole("admin");
  const t = await ownedTrack(u, trackId);
  if (!t) return;
  // The track was found as the person (ownedTrack); retiring its files needs the app's own connection, on purpose.
  await asSystem(() => removeTrack(u, t));
  await audit(u.id, "deleted_track", trackLabel(t));
  done();
  redirect(back.startsWith("/dashboard") ? back : "/dashboard/review");
}

/** Starts a new Prepare for set batch. Tracks stay kept; they just leave the page. */
export async function clearKept() {
  await clearKeptTracks(await requireRole("admin"));
  done();
}

/**
 * Read-only, for the expanded player: whether Played out can be offered on this track. Null for anything not on the desk,
 * in ops View as (read-only: no Played out there), and for anyone the action below refuses (a Member, a label desk). The one
 * source for these flags; the player track itself stays lean.
 */
export async function playerTrackState(trackId: number) {
  if (await viewingAs()) return null;
  const u = await requireUser();
  if (!canMarkPlayedOut(u)) return null;
  return (await trackStateFor(u, Number(trackId))) ?? null;
}

/** Kept tracks only: tells the sender it was played in a set. DJ desks only, owner and A&R / Admin, as the batch below. */
export async function playedOut(trackId: number, note: string) {
  const u = await requireUser();
  if (!canMarkPlayedOut(u)) return false;
  const t = await ownedTrack(u, trackId);
  if (!t || t.decision !== "kept") return false;
  await trackUse(u.id, "played_out");
  const ok = await markPlayedOut(u, t, String(note || ""));
  if (ok) await audit(u.id, "played_out", trackLabel(t), t.id);
  done();
  return ok;
}

/**
 * The pick page (any day) and Prepare's "Played it out": tells each chosen sender their kept track was played out.
 * DJ desks only, owner and A&R / Admin. From the pick page, only its list (kept in the last 14 days, not
 * evaluation-only) can be marked, and an open Monday prompt closes for the week. From Prepare, any kept track the
 * sender didn't mark evaluation-only.
 */
export async function playedOutBatch(trackIds: number[], note: string, from: "pick" | "prepare" = "pick") {
  const u = await requireRole("admin");
  if (!canMarkPlayedOut(u)) return 0;
  const prompt = from === "pick" ? await playedOutPrompt(u) : null;
  const picks = from === "pick" ? await playedOutPicks(u) : null;
  const allowed = picks ? new Set(picks.tracks.map((t) => t.id)) : null;
  let marked = 0;
  for (const id of (Array.isArray(trackIds) ? trackIds : []).slice(0, 50)) {
    if (allowed && !allowed.has(id)) continue;
    const t = await ownedTrack(u, id);
    if (!t || !markableOnPrepare(t) || !(await markPlayedOut(u, t, String(note || "")))) continue;
    await audit(u.id, "played_out", trackLabel(t), t.id);
    marked++;
  }
  if (prompt) await closePlayedOutPrompt(u.id, prompt.key);
  if (marked) await trackUse(u.id, "played_out");
  done();
  return marked;
}

/** "None this weekend": closes the Monday prompt without telling anyone anything. */
export async function skipPlayedOutPrompt() {
  const u = await requireRole("admin");
  const prompt = await playedOutPrompt(u);
  if (prompt) await closePlayedOutPrompt(u.id, prompt.key);
  done();
}

export async function getReplyTemplates(): Promise<string[]> {
  return templatesOf((await requireUser()).id);
}

export async function saveReplyTemplate(text: string): Promise<string[]> {
  const u = await requireUser();
  const t = cleanLines(text, 2000);
  const list = await templatesOf(u.id);
  if (t && !list.includes(t) && list.length < 10) list.push(t);
  await q.run("UPDATE users SET reply_templates = ? WHERE id = ?", JSON.stringify(list), u.id);
  return list;
}

export async function deleteReplyTemplate(index: number): Promise<string[]> {
  const u = await requireUser();
  const list = (await templatesOf(u.id)).filter((_, i) => i !== index);
  await q.run("UPDATE users SET reply_templates = ? WHERE id = ?", JSON.stringify(list), u.id);
  return list;
}

/** A private note on a sender, or on one of their tracks. False when nothing was saved: it was empty, or the track or sender is gone. */
export async function addNote(senderId: number, trackId: number | null, form: FormData): Promise<boolean> {
  const u = await requireUser();
  const body = cleanLines(form.get("body"), 4000);
  const s = await ownedSender(u, senderId);
  if (!body || !s) return false;
  // The track must be this sender's, so a note can't be filed against someone else's music.
  if (trackId && (await ownedTrack(u, trackId))?.sender_id !== s.id) return false;
  // A copy added from Projects has no note box (ReviewPanel), so a note can't be filed against one here either.
  if (await asPerson(u.actor_id, () => isProjectCopy(u.id, trackId))) return false;
  // Written as the person (B8): the database also checks the note lands on a desk they may work.
  await asPerson(u.actor_id, () => logEvent({ user_id: u.id, actor_id: u.actor_id, sender_id: senderId, track_id: trackId, type: "note", detail: body }));
  await audit(u.id, "noted", s.name, trackId);
  done();
  return true;
}

export type { ReplyResult } from "@/lib/prepare-actions";

export async function replyToSender(senderId: number, trackId: number | null, form: FormData): Promise<ReplyResult> {
  // Signed in first; then a copy added from Projects (board #406) has no one to reply to.
  const desk = await requireUser();
  if (await isProjectCopy(desk.id, trackId)) return { status: "refused", message: NO_REPLY_FROM_PROJECTS };
  const r = await sendReply(await requireUser(), senderId, trackId, String(form.get("body") || ""));
  // A refused reply changed nothing, so the page needn't refresh.
  if (r.status !== "refused") done();
  return r;
}

/** Asks the sender for stems (emails them once) so they can upload them from their receipt page. */
export async function askForStems(trackId: number) {
  const u = await requireUser();
  const t = await ownedTrack(u, trackId);
  if (!t) return;
  await requestStems(u, t);
  await audit(u.id, "stems_requested", trackLabel(t), t.id);
  done();
}

/** Set prep on a kept track: energy (1–5, or null) and labelled cue points. False when the track is no longer on this desk. */
export async function savePrep(trackId: number, energy: number | null, cues: { at: number; label: string }[]): Promise<boolean> {
  const u = await requireUser();
  const t = await ownedTrack(u, trackId);
  if (!t) return false;
  const e = energy && Number.isInteger(energy) && energy >= 1 && energy <= 5 ? energy : null;
  const clean = parseCues(JSON.stringify(cues), t.duration);
  await q.run("UPDATE tracks SET energy = ?, cues = ? WHERE id = ?", e, JSON.stringify(clean), t.id);
  done();
  return true;
}

export async function blockSender(senderId: number, blocked: boolean) {
  const u = await requireRole("admin");
  const s = await ownedSender(u, senderId);
  if (!s) return;
  await setBlocked(u, s, !!blocked);
  await audit(u.id, blocked ? "blocked" : "unblocked", s.name);
  done();
}

/** Keep or pass every track of a release still waiting for a decision, in one go. */
export async function decideRelease(releaseId: string, decision: Decision) {
  await applyFolderDecision(await requireUser(), releaseId, decision);
}

/** Answers every undecided track of a folder. Returns how many changed. */
export async function decideFolder(releaseId: string, decision: Decision): Promise<number> {
  return applyFolderDecision(await requireUser(), releaseId, decision);
}

async function applyFolderDecision(u: Awaited<ReturnType<typeof requireUser>>, releaseId: string, decision: Decision) {
  if (!isDecision(decision)) return 0;
  const tracks = await q.all<{ id: number }>(
    "SELECT id FROM tracks WHERE user_id = ? AND release_id = ? AND deleted_at IS NULL AND decision IS NULL",
    u.id,
    releaseId,
  );
  let changed = 0;
  for (const { id } of tracks) {
    const t = await ownedTrack(u, id);
    if (t && (await decide(u, t, decision))) changed++;
  }
  await trackUse(u.id, "decide");
  await audit(u.id, decision, `release · ${tracks.length} tracks`);
  done();
  return changed;
}

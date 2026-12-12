"use server";

/**
 * Team notes on the website (board #505, spec v3 §5): on a whole callout, a whole project, or one of a project's own
 * tracks. The same rules as the app's routes (src/lib/team-notes.ts): the target must be this desk's, the database
 * sets the author from the session, and only the author (during their current stay), the owner and A&R / Admins delete.
 */
import { requireUser } from "@/lib/auth";
import { rateKey } from "@/lib/app-desk";
import { allow } from "@/lib/ratelimit";
import { addNote, deleteNote, notesOn, notesSolo, ownTarget, type NoteTarget } from "@/lib/team-notes";
import { done } from "./common";

const KINDS: readonly NoteTarget["kind"][] = ["callout", "project", "projectTrack"];
const HOUR = 3_600_000;

/** The Notes sheet's list: { notes, solo }, or null for another desk's target, a missing one or a bad id. */
export async function teamNotesFor(kind: NoteTarget["kind"], id: number) {
  const u = await requireUser();
  const target = { kind, id: Number(id) };
  // The limit first, as the app's routes do, so lookups count too.
  if (!(await allow("app_notes_read", rateKey(u), 600, HOUR))) return null;
  if (!KINDS.includes(kind) || !Number.isSafeInteger(target.id) || !(await ownTarget(u, target))) return null;
  const [notes, solo] = await Promise.all([notesOn(u, target), notesSolo(u.id)]);
  return { notes, solo };
}

export async function addTeamNote(kind: NoteTarget["kind"], id: number, body: string): Promise<string | null> {
  const u = await requireUser();
  const target = { kind, id: Number(id) };
  // One limit with the app's route (app_team_note), per person on the desk, checked first as the route does.
  if (!(await allow("app_team_note", rateKey(u), 120, HOUR))) return "Too many notes. Try again shortly.";
  if (!KINDS.includes(kind) || !Number.isSafeInteger(target.id) || !(await ownTarget(u, target))) return "Not found";
  if (!(await addNote(u, target, typeof body === "string" ? body : ""))) return "Write something first.";
  done();
  return null;
}

export async function deleteTeamNote(noteId: number) {
  const u = await requireUser();
  if (!(await allow("app_note_delete", rateKey(u), 120, HOUR))) return;
  if (Number.isSafeInteger(Number(noteId))) await deleteNote(u, Number(noteId));
  done();
}

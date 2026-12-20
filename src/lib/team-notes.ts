import "server-only";
import { cleanLines } from "./clean-text";
import { asPerson, now, q, type User } from "./db";

type Desk = Pick<User, "id" | "role" | "actor_id">;

/** What a team note is on: a whole callout, a whole project, or one of a project's own tracks (board #505). */
export type NoteTarget = { kind: "callout" | "project" | "projectTrack"; id: number };

const COLUMN = { callout: "collection_id", project: "folder_id", projectTrack: "library_track_id" } as const;
const OWNER_TABLE = { callout: "collections", project: "library_folders", projectTrack: "library_tracks" } as const;

/** Notes on a callout or project are short, like team comments; a note on a project track is a track note (spec v2 §5). */
export const NOTE_MAX = { callout: 1000, project: 1000, projectTrack: 4000 } as const;
const FORMER = "Former teammate";

/** The target is this desk's (read as the person): else the caller answers the same "Not found" as for a missing one. */
export async function ownTarget(desk: Desk, t: NoteTarget) {
  const row = await asPerson(desk.actor_id, () => q.get<{ ok: number }>(`SELECT 1 AS ok FROM ${OWNER_TABLE[t.kind]} WHERE id = ? AND user_id = ?`, t.id, desk.id));
  return !!row;
}

/** Owner and A&R / Admins delete any note on their desk; anyone else only their own (as team comments, removeComment). */
const canDelete = (desk: Desk, authorId: number | null) => desk.role === "owner" || desk.role === "admin" || (authorId !== null && authorId === desk.actor_id);

/**
 * SQL: the note's author is on the desk now and wrote it during this stay: the desk's own account, or a teammate whose
 * current membership began before the note. Someone who left, or left and came back, is a former teammate for every
 * note written before they rejoined (Safety, 11 Dec: a re-added person sees the desk as a new member would).
 */
const CURRENT_AUTHOR = `(n.author_id = n.account_id OR EXISTS (SELECT 1 FROM account_members m
  WHERE m.account_id = n.account_id AND m.user_id = n.author_id AND m.created_at <= n.created_at))`;

/**
 * A target's notes, newest first, at most 200: { id, author, body, createdAt, canDelete }. A former teammate's notes
 * read FORMER, and the answer carries no email, account id or avatar for anyone (Safety, 11 Dec).
 */
export async function notesOn(desk: Desk, t: NoteTarget) {
  const rows = await asPerson(desk.actor_id, () =>
    q.all<{ id: number; author_id: number | null; author: string | null; current: boolean; body: string; created_at: number }>(
      `SELECT n.id, n.author_id, u.name AS author, ${CURRENT_AUTHOR} AS current, n.body, n.created_at
       FROM team_notes n LEFT JOIN users u ON u.id = n.author_id
       WHERE n.account_id = ? AND n.${COLUMN[t.kind]} = ? ORDER BY n.created_at DESC, n.id DESC LIMIT 200`,
      desk.id, t.id,
    ),
  );
  return rows.map((r) => {
    const current = !!r.current && r.author_id !== null && !!r.author;
    return {
      id: Number(r.id),
      author: current ? (r.author as string) : FORMER,
      body: r.body,
      createdAt: Number(r.created_at),
      canDelete: canDelete(desk, current ? Number(r.author_id) : null),
    };
  });
}

/** How many notes each target has, for a list's "Notes 3". Ids come from the caller's own desk-scoped query. */
export async function noteCounts(desk: Desk, kind: NoteTarget["kind"], ids: number[]) {
  const counts = new Map<number, number>();
  if (!ids.length) return counts;
  const rows = await asPerson(desk.actor_id, () =>
    q.all<{ id: number; n: number }>(
      `SELECT ${COLUMN[kind]} AS id, COUNT(*)::int AS n FROM team_notes WHERE account_id = ? AND ${COLUMN[kind]} IN (${ids.map(() => "?").join(",")}) GROUP BY ${COLUMN[kind]}`,
      desk.id, ...ids,
    ),
  );
  for (const r of rows) counts.set(Number(r.id), Number(r.n));
  return counts;
}

/** True when the desk has no teammates: its Notes are the person's own ("Only you see notes.", spec v3 §5). */
export async function notesSolo(deskId: number) {
  return !(await q.get<{ ok: number }>("SELECT 1 AS ok FROM account_members WHERE account_id = ? LIMIT 1", deskId));
}

/** Adds a note as the person; the database sets the author from the session. Text is trimmed to the target's limit. */
export async function addNote(desk: Desk, t: NoteTarget, body: string) {
  // Cleaned first, so a body of hidden characters alone gets "Write something first.", never a 500.
  const text = cleanLines(body, NOTE_MAX[t.kind]);
  if (!text) return false;
  await asPerson(desk.actor_id, () => q.run(`INSERT INTO team_notes (account_id, ${COLUMN[t.kind]}, body, created_at) VALUES (?,?,?,?)`, desk.id, t.id, text, now()));
  return true;
}

/**
 * Deletes one note on this desk: the author their own, written during their current stay; the owner and A&R / Admins
 * any (so a former teammate's notes are theirs to remove). A note that's missing, on another desk, or not theirs to delete changes nothing.
 */
export async function deleteNote(desk: Desk, noteId: number) {
  return asPerson(desk.actor_id, () =>
    desk.role === "owner" || desk.role === "admin"
      ? q.run("DELETE FROM team_notes WHERE id = ? AND account_id = ?", noteId, desk.id)
      : q.run(`DELETE FROM team_notes n WHERE n.id = ? AND n.account_id = ? AND n.author_id = ? AND ${CURRENT_AUTHOR}`, noteId, desk.id, desk.actor_id),
  );
}

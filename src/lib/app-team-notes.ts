import "server-only";
import { rateKey } from "./app-desk";
import { appTrackId } from "./app-track-id";
import { body, fail, json } from "./api-v1";
import type { User } from "./db";
import { allow } from "./ratelimit";
import { addNote, notesOn, ownTarget, type NoteTarget } from "./team-notes";

/**
 * The app's Notes screen on a callout, a project or a project track, for a desk appDesk already checked (so a person
 * removed from the desk got 409 deskGone first). GET → { notes }, newest first; POST { body } → { ok }. Another desk's
 * target, a missing one and a bad id all answer the same "Not found". Plain text, never HTML.
 */
export async function notesGet(u: User, kind: NoteTarget["kind"], rawId: string) {
  if (!(await allow("app_notes_read", rateKey(u), 600, 3_600_000))) return fail("Too many requests. Try again shortly.", 429);
  const id = appTrackId(rawId);
  if (!id || !(await ownTarget(u, { kind, id }))) return fail("Not found", 404);
  return json({ notes: await notesOn(u, { kind, id }) });
}

export async function notesPost(req: Request, u: User, kind: NoteTarget["kind"], rawId: string) {
  if (!(await allow("app_team_note", rateKey(u), 120, 3_600_000))) return fail("Too many notes. Try again shortly.", 429);
  const id = appTrackId(rawId);
  if (!id || !(await ownTarget(u, { kind, id }))) return fail("Not found", 404);
  const raw = (await body(req)).body;
  if (!(await addNote(u, { kind, id }, typeof raw === "string" ? raw : ""))) return fail("Write something first.", 400);
  return json({ ok: true });
}

"use server";

/** Collections: create, choose which one receives, edit and delete. */
import { redirect } from "next/navigation";
import { routeToCollection } from "@/lib/desk";
import { createCallout, saveCalloutSettings } from "@/lib/callout-save";
import { revalidatePath } from "next/cache";
import { requireCallouts, requireRole } from "@/lib/auth";
import { asPerson, asSystem, q } from "@/lib/db";
import { audit } from "@/lib/audit";
import { removeCollection } from "@/lib/deletion";
import { sendReopenAlerts } from "@/lib/reopen";
import { done, ownCollection } from "./common";

/** Makes a callout; returns its id so + Add can file it into the folder it was made in. */
export async function createCollection(form: FormData): Promise<number | undefined> {
  const u = await requireCallouts();
  // The rules live in createCallout, shared with the app. The desk comes from the session, never from the request.
  const made = await createCallout(u, form.get("name"), !!form.get("activate"));
  if (!made) return;
  if (made.routed) revalidatePath(`/${u.handle}`);
  done();
  return made.id;
}

export async function setActiveCollection(id: number) {
  const u = await requireRole("admin");
  // Found as the person (B8). Routing changes the desk's own account row, which only the app may do for a team desk.
  const c = await asPerson(u.actor_id, () => ownCollection(u.id, id));
  if (!c) return;
  if (!(await routeToCollection(u, id))) return;
  await audit(u.id, "collection_activated", c.name);
  await sendReopenAlerts(u.id, { inRequest: true });
  done();
  revalidatePath(`/${u.handle}`);
}

export async function updateCollection(id: number, form: FormData) {
  const u = await requireCallouts();
  let genres: unknown = [];
  try {
    genres = JSON.parse(String(form.get("genres") || "[]"));
  } catch {}
  // The rules live in saveCalloutSettings, shared with the app; the form's whole contents are saved each time.
  const saved = await saveCalloutSettings(u, id, {
    name: String(form.get("name") || ""),
    closesOn: String(form.get("closes") || ""),
    tzOffsetMinutes: Number(form.get("tz") || 0),
    stopAt: form.get("max_tracks"),
    wanted: String(form.get("brief_wanted") || ""),
    bpmMin: form.get("bpm_min"),
    bpmMax: form.get("bpm_max"),
    vibe: String(form.get("brief_note") || ""),
    genres,
    sharePrivately: form.get("allow_sharing") === "on",
  });
  if (!saved) return;
  done();
  revalidatePath(`/${u.handle}`);
}

/** Deleting a collection is confirmed by typing its name in capitals; tracks in it are kept, unsorted. */
export async function deleteCollection(id: number, confirm: string) {
  const u = await requireRole("admin");
  const c = await asPerson(u.actor_id, () => ownCollection(u.id, id));
  if (!c) return;
  if (confirm.trim() !== c.name.trim().toUpperCase()) return;
  if ((await asPerson(u.actor_id, () => q.count("SELECT COUNT(*) AS n FROM collections WHERE user_id = ?", u.id))) <= 1) return; // the link always needs somewhere to route
  // Tracks fall back to "unsorted" (collection_id NULL) rather than being deleted; the artwork goes with it. Found as the
  // person above; retiring the artwork and re-routing the desk's link need the app's own connection, on purpose.
  await asSystem(() => removeCollection(u.id, id));
  await audit(u.id, "collection_deleted", c.name);
  done();
  redirect("/dashboard/collections");
}

"use client";

import { FormError } from "@/components/Feedback";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { analyzeAudio } from "@/lib/analyze";
import { fillFromFile, readTags } from "@/lib/tags";
import { Icon } from "@/components/Kit";
import { DropOutline, usePageDrop } from "@/components/usePageDrop";
import { DROP_FAILED, skippedNote, type Dropped } from "@/lib/dropped-files";
import { createProject } from "../actions/music";
import { GHOST, LIME } from "../kitButtons";

// held: stored and waiting for the next virus-check batch while the scanner sleeps; it's added within about 20 minutes.
// uploadId: sent without a clear answer, so it may be added already. folderId: the new project it was first sent to, or
// null for none; a try again goes to the same place. startedAs: its last upload, named when the file is sent again so
// that one gives its place back.
type Item = { file: File; title: string; artist: string; status: "ready" | "uploading" | "done" | "error"; progress: number; error?: string; held?: boolean; uploadId?: string; startedAs?: string; folderId?: number | null };

// The same line as PROJECT_SAVE_RETRY (src/lib/library.ts, server only): every upload here lands in Projects.
const SAVE_UNKNOWN = "We couldn't check whether your track was added. Try again. It won't be added twice.";
// Longer than the finish route may take (90 s, for the virus check), so only a dead connection ends here.
const ANSWER_MS = 120_000;
// Answers to a finish that mean this upload is over: it expired, never arrived, or its file was refused.
const OVER = [400, 410, 413, 415, 422];

// A locked field sits flat in its row: muted text, no fill, the soft edge. Never faded, so the title stays readable: Safari
// fades disabled text by itself, hence the text fill; "!" because Day and System give every field a white fill.
const FIELD =
  "input text-[12px] disabled:cursor-not-allowed disabled:border-line disabled:bg-transparent! disabled:text-mute disabled:opacity-100 disabled:[-webkit-text-fill-color:currentcolor]";

/** A failed or lost request answers `ok: false` with status 0, so the list always moves on. `data` is always an object. */
const post = (url: string, body: object) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ANSWER_MS) })
    .then(async (r) => ({ ok: r.ok, status: r.status, data: asFields(await r.json().catch(() => null)) }))
    .catch(() => ({ ok: false, status: 0, data: asFields(null) }));
const asFields = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
/** The server's own words for what went wrong; undefined when the answer has none (an error page, a cut-off answer). */
const said = (data: Record<string, unknown>) => (typeof data.error === "string" && data.error ? data.error : undefined);

/** Sent, and added or about to be: the answer was lost, or the track is being prepared. */
const mayBeAdded = (it: Item) => !!it.held || !!it.uploadId;

/**
 * The owner adds their own files (promos that came by email, a USB stick, their own music). Same safe path as a send:
 * straight to storage, checked as real audio, then added. `api` is the upload route (`${api}` starts, `${api}/complete`
 * finishes): a collection's (/api/collections/[id]/upload) or Projects's (/api/music/upload). `elsewhere` names where the
 * tracks land when that isn't the page it's on (a collection's Add tracks goes to Projects, owner 13 Nov).
 * Only the Projects route is used today. Before using a collection's: its look-up for an already saved track goes back
 * two hours only (trackForUpload, src/lib/intake.ts), so a later retry here could add a second copy, and SAVE_UNKNOWN
 * promises it can't.
 */
export function OwnerUpload({
  api,
  heading,
  note,
  startOpen = false,
  fields = {},
  elsewhere,
  fromMenu = false,
  pageDrop,
}: {
  api: string;
  heading: string;
  note?: string;
  /** Opened by "Upload audio" in the "+" menu (the ft:add-audio event), straight to the file picker; no button of its own. */
  fromMenu?: boolean;
  startOpen?: boolean;
  /** Sent with the start, e.g. the project to add to. */
  fields?: Record<string, unknown>;
  /** Where the tracks land, when it isn't this page. */
  elsewhere?: { label: string; href: string };
  /**
   * Files or folders dropped anywhere on the page come here (laptop and desktop; the picker stays for phones). "project":
   * one folder dropped on its own becomes a new project named after it, made when the tracks are added. "here": they go
   * where this upload already sends them.
   */
  pageDrop?: "project" | "here";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(startOpen);
  const [items, setItems] = useState<Item[]>([]);
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [skipped, setSkipped] = useState("");
  // A dropped folder's name: the project made for these tracks when they're added (pageDrop "project").
  const [newProject, setNewProject] = useState<string | null>(null);
  const madeProject = useRef<number | null>(null);
  const dragging = usePageDrop(
    !!pageDrop && !busy,
    (d: Dropped) => {
      setOpen(true);
      setSkipped(skippedNote(d));
      if (!d.audio.length) return setError("Nothing to add: drop WAV or MP3 files, or a folder of them.");
      // Once a dropped folder's project is filled, the next drop starts fresh instead of joining it unasked.
      const finished = madeProject.current !== null && items.length > 0 && items.every((it) => it.status === "done");
      if (finished) {
        madeProject.current = null;
        setNewProject(null);
      }
      // Rows kept from before Close have their own project already, so a folder dropped beside them still gets its own.
      const fresh = finished || (madeProject.current === null && items.every(mayBeAdded));
      // 60: the longest name the server keeps for a folder, so the heading matches what's saved.
      if (pageDrop === "project" && d.folder && fresh) setNewProject(d.folder.slice(0, 60));
      pick(d.audio, finished);
    },
    () => (setOpen(true), setError(DROP_FAILED)),
  );
  const input = useRef<HTMLInputElement>(null);
  // "Upload audio" in the "+" menu goes straight to the file picker. The input is always on the page in this mode, so
  // the click happens inside the tap (iOS Safari opens a picker only from a tap); choosing files opens the rest.
  // Rows kept when the panel was closed show first, so nobody picks the same file again before seeing them.
  const keptRows = !open && items.length > 0;
  useEffect(() => {
    if (!fromMenu) return;
    const go = () => (keptRows ? setOpen(true) : input.current?.click());
    window.addEventListener("ft:add-audio", go);
    return () => window.removeEventListener("ft:add-audio", go);
  }, [fromMenu, keptRows]);
  // The rows as they are now: sendAll runs for minutes, and a later row can still be edited meanwhile.
  const rows = useRef(items);
  useEffect(() => {
    rows.current = items;
  }, [items]);
  const sending = useRef(false);
  const patch = (i: number, p: Partial<Item>) => setItems((list) => list.map((it, j) => (j === i ? { ...it, ...p } : it)));

  async function pick(files: FileList | File[] | null, replace = false) {
    setError("");
    const chosen = Array.from(files ?? []).filter((f) => /\.(wav|mp3)$/i.test(f.name));
    if (!chosen.length) return setError("Choose WAV or MP3 files.");
    const fresh: Item[] = chosen.map((file) => ({ file, title: file.name.replace(/\.(wav|mp3)$/i, ""), artist: "", status: "ready", progress: 0 }));
    setItems((list) => [...(replace ? list.filter(mayBeAdded) : list), ...fresh]);
    // Fills only what the owner hasn't changed while the file was being read (src/lib/tags.ts fillFromFile), and nothing
    // once the row is sent: the server wouldn't have it.
    fresh.forEach((it) =>
      readTags(it.file).then((read) =>
        setItems((list) =>
          list.map((x) => {
            if (x.file !== it.file || x.status !== "ready") return x;
            const { title, artist } = fillFromFile({ ...read, title: x.title, artist: x.artist }, { ...read, title: it.title, artist: it.artist }, read);
            return { ...x, title, artist };
          }),
        ),
      ),
    );
  }

  /**
   * Finishes a stored upload. Until the server says the upload is over, its id stays on the item: the track may have been
   * added with only the answer lost, and asking about the same id again gives that track, never a second one. Added only
   * when the answer names the track or says it's held. Returns the answer's status, or 0 when it isn't a real answer from
   * the server.
   */
  async function finish(i: number, it: Item, uploadId: string) {
    const analysis = await analyzeAudio(it.file).catch(() => null);
    const done = await post(`${api}/complete`, { uploadId, ...(analysis ?? {}) });
    const { id, held } = done.data;
    const error = said(done.data);
    if (done.ok && (held === true || typeof id === "number" || typeof id === "string")) {
      patch(i, { status: "done", progress: 1, held: held === true, uploadId: undefined });
      return done.status;
    }
    const status = !done.ok && error ? done.status : 0;
    patch(i, { status: "error", error: status ? error : SAVE_UNKNOWN, uploadId: OVER.includes(status) ? undefined : uploadId });
    return status;
  }

  /** Sends one file. Returns the last answer's status: 0 when the connection was lost or the answer wasn't a real one. */
  async function upload(i: number, it: Item) {
    const folderId = it.folderId === undefined ? madeProject.current : it.folderId;
    patch(i, { status: "uploading", progress: 0, error: undefined, folderId });
    if (it.uploadId) {
      // Tried before without a clear answer: ask about that upload first. One that expired is sent again from the start.
      // Any other refusal shows the server's words, and the next press starts again.
      const status = await finish(i, it, it.uploadId);
      if (status !== 410) return status;
      patch(i, { status: "uploading", error: undefined });
    }
    const start = await post(api, { ...fields, ...(folderId ? { folderId } : {}), fileName: it.file.name, size: it.file.size, title: it.title, artist: it.artist, rights, replaces: it.startedAs });
    const { target: to, uploadId } = start.data;
    if (!start.ok || !to || typeof uploadId !== "string") {
      patch(i, { status: "error", error: said(start.data) || "Couldn't start the upload." });
      return !start.ok && said(start.data) ? start.status : 0;
    }
    patch(i, { startedAs: uploadId });
    const target = to as { url: string; headers: Record<string, string> };
    const status = await new Promise<number>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", target.url);
      for (const [k, v] of Object.entries(target.headers)) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => e.lengthComputable && patch(i, { progress: (e.loaded / e.total) * 0.95 });
      xhr.onload = () => resolve(xhr.status);
      xhr.onerror = () => resolve(0);
      xhr.send(it.file);
    });
    if (status < 200 || status >= 300) {
      patch(i, { status: "error", error: "The upload didn't go through. Check your connection and try again." });
      return status;
    }
    return finish(i, it, uploadId);
  }

  /** One run at a time: a second press can land before the button turns off. */
  async function sendAll() {
    if (sending.current) return;
    sending.current = true;
    try {
      await sendRows();
    } finally {
      sending.current = false;
    }
  }

  async function sendRows() {
    if (!rights) return setError("Confirm you're allowed to keep these files on FloorTest.");
    if (items.some((it) => it.status !== "done" && !it.title.trim())) return setError("Every track needs a title.");
    setError("");
    setBusy(true);
    if (newProject && !madeProject.current) {
      const made = await createProject(newProject).catch(() => ({ ok: false as const, error: "Couldn't make the project. Try again." }));
      if (!made.ok) {
        setBusy(false);
        return setError(made.error);
      }
      madeProject.current = made.id;
    }
    let last = 0;
    for (let i = 0; i < items.length; i++) if (items[i].status !== "done") last = await upload(i, rows.current[i]);
    setBusy(false);
    // A refresh that fails becomes a full page load, which would lose these files and what each one says. So only after a
    // real answer: none while the connection or the server looks down, or the person may no longer open this page.
    if (last >= 200 && last < 500 && last !== 401 && last !== 403) router.refresh();
  }

  /** Rows that may be added already, or will be once prepared, stay, so the same file isn't picked and added a second time. */
  function close() {
    setOpen(false);
    setItems(items.filter(mayBeAdded));
    setSkipped("");
    setNewProject(null);
    madeProject.current = null;
  }

  const picker = (
    <input ref={input} type="file" accept=".wav,.mp3,audio/wav,audio/mpeg" multiple hidden aria-label="Choose WAV or MP3 files to add" onChange={(e) => (setOpen(true), pick(e.target.files), (e.target.value = ""))} />
  );
  const outline = <DropOutline show={dragging} label={pageDrop === "project" ? "Drop a folder to make a project, or tracks to add" : "Drop tracks to add them here"} />;
  if (!open && fromMenu) return (
    <>
      {picker}
      {outline}
    </>
  );
  if (!open)
    return (
      <>
      {outline}
      <button type="button" onClick={() => setOpen(true)} className={GHOST}>
        <Icon name="plus" className="size-3.5" />
        Add tracks
      </button>
      </>
    );

  const waiting = items.filter((it) => it.status !== "done").length;
  // One that may be added already keeps the title and artist it was sent with: a change here wouldn't reach it.
  const locked = (it: Item) => (it.status !== "ready" && it.status !== "error") || !!it.uploadId;
  return (
    <section aria-label="Add your own tracks" className="w-full basis-full border-t border-dashed border-line-2 pt-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[13px] font-semibold text-bone">{newProject ? `New project: ${newProject}` : heading}</h3>
          {note && <p className="mt-1 text-[12px] text-mute">{note}</p>}
        </div>
        <button type="button" onClick={close} disabled={busy} className="tap-text text-[11px] font-bold text-mute hover:text-bone">
          Close
        </button>
      </div>
      {outline}
      {picker}
      {skipped && <p className="mt-2 text-[12px] text-mute">{skipped}</p>}
      <button type="button" onClick={() => input.current?.click()} disabled={busy} className={`${GHOST} mt-3`}>
        Choose WAV or MP3 files
      </button>
      {items.length > 0 && (
        <ul className="mt-3 flex flex-col gap-2">
          {items.map((it, i) => (
            <li key={i} className="rounded-[11px] border border-line bg-well p-2.5 text-[12px]">
              <p className="truncate text-faint">{it.file.name}</p>
              <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                <input value={it.title} onChange={(e) => patch(i, { title: e.target.value })} disabled={locked(it)} aria-label={`Title for ${it.file.name}`} placeholder="Title" className={FIELD} />
                <input value={it.artist} onChange={(e) => patch(i, { artist: e.target.value })} disabled={locked(it)} aria-label={`Artist for ${it.file.name}`} placeholder="Artist" className={FIELD} />
              </div>
              {it.status === "uploading" && (
                // The bar follows the exact fraction (a scaleX, so it stays on the compositor and never restarts its
                // easing between progress events); the number read out is the floored percent.
                <div className="mt-2 h-1 overflow-hidden rounded bg-line" role="progressbar" aria-label={`Uploading ${it.file.name}`} aria-valuenow={Math.floor(it.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full w-full origin-left bg-lime transition-transform duration-200 ease-linear" style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, it.progress))})` }} />
                </div>
              )}
              {/* Always there, so a screen reader hears the words when they arrive. */}
              <div role="status">
                {it.status === "done" && (
                  <p className="mt-1.5 text-lime">
                    {it.held
                      ? `Preparing… It appears ${elsewhere ? `in ${elsewhere.label}` : "here"} once it's added.`
                      : elsewhere
                        ? `Added to ${elsewhere.label}`
                        : "Added"}
                  </p>
                )}
              </div>
              <FormError className="mt-1.5">{it.error}</FormError>
            </li>
          ))}
        </ul>
      )}
      <label className="mt-3 flex items-start gap-2 text-[12px] text-mute">
        <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-0.5 size-4 accent-lime" />
        <span>I own these recordings or have the rights holders&apos; permission to keep them on FloorTest.</span>
      </label>
      {error && (
        <p role="alert" className="mt-2 text-[12px] text-danger">
          {error}
        </p>
      )}
      {items.length > 0 && (
        <button type="button" onClick={sendAll} disabled={busy || !waiting} className={`${LIME} mt-3`}>
          {busy ? "Adding…" : waiting ? `Add ${waiting} track${waiting === 1 ? "" : "s"}` : items.some((it) => it.held) ? "Preparing…" : "All added"}
        </button>
      )}
      {madeProject.current && newProject && items.length > 0 && !waiting && (
        <Link href={`/dashboard/projects/${madeProject.current}`} className={`${GHOST} mt-3`}>
          Open {newProject}
        </Link>
      )}
      {elsewhere && items.some((it) => it.status === "done") && (
        <Link href={elsewhere.href} className={`${GHOST} mt-3`}>
          Open {elsewhere.label}
        </Link>
      )}
    </section>
  );
}

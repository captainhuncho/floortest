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
type Item = { file: File; title: string; artist: string; status: "ready" | "uploading" | "done" | "error"; progress: number; error?: string; held?: boolean };

/**
 * The owner adds their own files (promos that came by email, a USB stick, their own music). Same safe path as a send:
 * straight to storage, checked as real audio, then added. `api` is the upload route (`${api}` starts, `${api}/complete`
 * finishes): a collection's (/api/collections/[id]/upload) or Projects's (/api/music/upload). `elsewhere` names where the
 * tracks land when that isn't the page it's on (a collection's Add tracks goes to Projects, owner 13 Nov).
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
  // After the panel closes itself: how many tracks are still being checked for viruses. No time promise on screen
  // (owner, 12 Dec) until the scan times are measured.
  const [heldAfter, setHeldAfter] = useState(0);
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
      const fresh = finished || !items.length;
      // 60: the longest name the server keeps for a folder, so the heading matches what's saved.
      if (pageDrop === "project" && d.folder && fresh) setNewProject(d.folder.slice(0, 60));
      pick(d.audio, finished);
    },
    () => (setOpen(true), setError(DROP_FAILED)),
  );
  const input = useRef<HTMLInputElement>(null);
  // "Upload audio" in the "+" menu goes straight to the file picker. The input is always on the page in this mode, so
  // the click happens inside the tap (iOS Safari opens a picker only from a tap); choosing files opens the rest.
  useEffect(() => {
    if (!fromMenu) return;
    const go = () => input.current?.click();
    window.addEventListener("ft:add-audio", go);
    return () => window.removeEventListener("ft:add-audio", go);
  }, [fromMenu]);
  const patch = (i: number, p: Partial<Item>) => setItems((list) => list.map((it, j) => (j === i ? { ...it, ...p } : it)));

  async function pick(files: FileList | File[] | null, replace = false) {
    setError("");
    const chosen = Array.from(files ?? []).filter((f) => /\.(wav|mp3)$/i.test(f.name));
    if (!chosen.length) return setError("Choose WAV or MP3 files.");
    const fresh: Item[] = chosen.map((file) => ({ file, title: file.name.replace(/\.(wav|mp3)$/i, ""), artist: "", status: "ready", progress: 0 }));
    const start = replace ? 0 : items.length;
    setItems((list) => [...(replace ? [] : list), ...fresh]);
    // Fills only what the owner hasn't changed while the file was being read (src/lib/tags.ts fillFromFile).
    fresh.forEach((it, k) =>
      readTags(it.file).then((read) =>
        setItems((list) =>
          list.map((x, j) => {
            if (j !== start + k) return x;
            const { title, artist } = fillFromFile({ ...read, title: x.title, artist: x.artist }, { ...read, title: it.title, artist: it.artist }, read);
            return { ...x, title, artist };
          }),
        ),
      ),
    );
  }

  /** Uploads one file; answers how it ended, so Add can tell when every file is in. */
  async function upload(i: number, it: Item): Promise<"done" | "held" | "error"> {
    const post = (url: string, body: object) =>
      fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }));
    patch(i, { status: "uploading", progress: 0, error: undefined });
    const start = await post(api, { ...fields, ...(madeProject.current ? { folderId: madeProject.current } : {}), fileName: it.file.name, size: it.file.size, title: it.title, artist: it.artist, rights });
    if (!start.ok) return fail(i, start.data.error || "Couldn't start the upload.");
    const target = start.data.target as { url: string; headers: Record<string, string> };
    const status = await new Promise<number>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", target.url);
      for (const [k, v] of Object.entries(target.headers)) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => e.lengthComputable && patch(i, { progress: (e.loaded / e.total) * 0.95 });
      xhr.onload = () => resolve(xhr.status);
      xhr.onerror = () => resolve(0);
      xhr.send(it.file);
    });
    if (status < 200 || status >= 300) return fail(i, "The upload didn't go through. Check your connection and try again.");
    const analysis = await analyzeAudio(it.file).catch(() => null);
    const done = await post(`${api}/complete`, { uploadId: start.data.uploadId, ...(analysis ?? {}) });
    if (!done.ok) return fail(i, done.data.error || "The file didn't save, so nothing was added. Try again.");
    patch(i, { status: "done", progress: 1, held: !!done.data.held });
    return done.data.held ? "held" : "done";
  }

  function fail(i: number, error: string): "error" {
    patch(i, { status: "error", error });
    return "error";
  }

  /** Closes the panel and forgets its files; the page's track list shows what was added. */
  function close() {
    setOpen(false);
    setItems([]);
    setSkipped("");
    setNewProject(null);
    madeProject.current = null;
  }

  async function sendAll() {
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
    const ended = [];
    for (let i = 0; i < items.length; i++) if (items[i].status !== "done") ended.push(await upload(i, items[i]));
    setBusy(false);
    router.refresh();
    // Every file in (owner, 12 Dec): the panel closes itself and the page shows the tracks with "Add tracks" again. Any
    // failure keeps it open with its message, so nothing is lost. Not when the tracks land elsewhere or in a new
    // project: those keep their "Open …" link.
    if (!ended.includes("error") && !elsewhere && !newProject) {
      setHeldAfter(ended.filter((e) => e === "held").length + items.filter((it) => it.status === "done" && it.held).length);
      close();
    }
  }

  const picker = (
    <input ref={input} type="file" accept=".wav,.mp3,audio/wav,audio/mpeg" multiple hidden aria-label="Choose WAV or MP3 files to add" onChange={(e) => (setOpen(true), pick(e.target.files), (e.target.value = ""))} />
  );
  const outline = <DropOutline show={dragging} label={pageDrop === "project" ? "Drop a folder to make a project, or tracks to add" : "Drop tracks to add them here"} />;
  const heldNote = heldAfter > 0 && (
    <p role="status" className="mt-2 text-[12px] text-mute">
      {heldAfter === 1 ? "Received. Checking for viruses; it appears here when the check passes." : `Received ${heldAfter} tracks. Checking for viruses; they appear here when the check passes.`}
    </p>
  );
  if (!open && fromMenu) return (
    <>
      {picker}
      {outline}
      {heldNote}
    </>
  );
  if (!open)
    return (
      <>
      {outline}
      <button type="button" onClick={() => (setHeldAfter(0), setOpen(true))} className={GHOST}>
        <Icon name="plus" className="size-3.5" />
        Add tracks
      </button>
      {heldNote}
      </>
    );

  const waiting = items.filter((it) => it.status !== "done").length;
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
                <input value={it.title} onChange={(e) => patch(i, { title: e.target.value })} disabled={it.status !== "ready" && it.status !== "error"} aria-label={`Title for ${it.file.name}`} placeholder="Title" className="input text-[12px]" />
                <input value={it.artist} onChange={(e) => patch(i, { artist: e.target.value })} disabled={it.status !== "ready" && it.status !== "error"} aria-label={`Artist for ${it.file.name}`} placeholder="Artist" className="input text-[12px]" />
              </div>
              {it.status === "uploading" && (
                // The bar follows the exact fraction (a scaleX, so it stays on the compositor and never restarts its
                // easing between progress events); the number read out is the floored percent.
                <div className="mt-2 h-1 overflow-hidden rounded bg-line" role="progressbar" aria-label={`Uploading ${it.file.name}`} aria-valuenow={Math.floor(it.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full w-full origin-left bg-lime transition-transform duration-200 ease-linear" style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, it.progress))})` }} />
                </div>
              )}
              {it.status === "done" && (
                <p className="mt-1.5 text-lime">
                  {it.held
                    ? `Received. Checking for viruses; it appears ${elsewhere ? `in ${elsewhere.label}` : "here"} within 20 minutes.`
                    : elsewhere
                      ? `Added to ${elsewhere.label}`
                      : "Added"}
                </p>
              )}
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
          {busy ? "Adding…" : waiting ? `Add ${waiting} track${waiting === 1 ? "" : "s"}` : "All added"}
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

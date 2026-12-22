"use client";

import { FormError } from "@/components/Feedback";
import { Req } from "@/components/Req";
import { useEffect, useRef, useState } from "react";
import { analyzeAudio } from "@/lib/analyze";
import { fmtBytes } from "@/lib/format";
import { MAX_RELEASE_TRACKS } from "@/lib/plans";
import { readTags, type Tags } from "@/lib/tags";
import { entriesOf, readDrop } from "@/lib/dropped-files";
import { Turnstile } from "@/components/Turnstile";
import { CANCELLED, MAX_BYTES, sendArtwork, uploadTrack } from "../../[handle]/useTrackUpload";
import { TransferScreen } from "../../[handle]/TransferScreen";
import { EmailCode, startEmailCheck, type TermsState } from "../../[handle]/EmailCode";
import { TermsTick } from "../../[handle]/TermsTick";
import { GenrePicker } from "../../[handle]/GenrePicker";
import { AI_CHOICES, AI_HELP, Choice, MIX_CHOICES, PLAY_CHOICES, RELEASE_CHOICES, playHelp } from "../../[handle]/Choice";
import { normalEmail } from "@/lib/email-normal";
import { Chip, Icon, SEG, segTab } from "@/components/Kit";
import { FIELD_LABEL } from "../kitButtons";

type Item = {
  file: File; tags: Tags; state: "waiting" | "sending" | "sent" | "failed"; progress: number; error?: string; genre?: string;
  /** Received and stored, waiting for the next virus-check batch: the track and its receipt email follow. */
  held?: boolean;
  /** Its last upload, named when the file is sent again so that one gives its place back. */
  uploadId?: string;
};
type Kind = "ep" | "album";

const audio = (f: File) => /\.(wav|mp3)$/i.test(f.name);
const releaseId = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"[b % 64]).join("");

/**
 * Send folders (an EP, album or set of tracks), to receivers whose plan accepts folders (Pro and Team), up to their folder size. Pick a folder or several files; each file's own details (title, artist,
 * album, track number, BPM, key, ISRC) fill the list, in track order. They arrive as one release the receiver can open,
 * keep or pass whole, and download as its own folder in a crate. Every file still goes through the usual checks.
 */
export function FolderSend({
  onDraft,
  handle,
  receiverName,
  genres,
  folderBytes,
  account,
  botCheckKey = null,
  trackArt = false,
  callout = null,
  presetGenre = "",
  receiverAsksPlay = false,
}: {
  onDraft?: (active: boolean, uploading: boolean) => void;
  /** The receiver's plan takes artwork: one optional cover for the whole release. */
  trackArt?: boolean;
  handle: string;
  receiverName: string;
  genres: string[];
  /** The receiver's folder limit (their plan). */
  folderBytes: number;
  /** Sending from a signed-in FloorTest account; otherwise the sender gives their name and email. */
  account?: { name: string; email: string };
  botCheckKey?: string | null;
  /** The collection (callout) receiving right now, shown on the transfer screen. */
  callout?: string | null;
  /** A genre the sender tapped in the receiver's brief; it starts as the folder's genre. */
  presetGenre?: string;
  /** The receiver is a label or A&R desk: one Evaluation only / OK to play choice for the whole folder. */
  receiverAsksPlay?: boolean;
}) {
  const abort = useRef<AbortController | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [who, setWho] = useState({ name: "", email: "", instagram: "", streaming: "" });
  const formRef = useRef<HTMLFormElement>(null);
  const [waiting, setWaiting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [release, setRelease] = useState<{ title: string; artist: string; kind: Kind }>({ title: "", artist: "", kind: "ep" });
  // A folder's genre: one for every track, or each track its own. The sender says which; the sender's own pick wins over a
  // genre tapped in the brief.
  const [chosenGenre, setGenre] = useState<string | null>(null);
  const genre = chosenGenre ?? presetGenre;
  const [genreMode, setGenreMode] = useState<"same" | "each">("same");
  const [message, setMessage] = useState("");
  const [artwork, setArtwork] = useState<File | null>(null);
  const artSent = useRef(false);
  const [play, setPlay] = useState("evaluation");
  const [aiUse, setAiUse] = useState("");
  const [mix, setMix] = useState("");
  const [releaseStatus, setReleaseStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  // The one Terms tick for senders without an account (Research brief, owner 15 Nov); the hash comes from the email check.
  // Shown until the server says this browser's confirmed email already accepted the current Terms (as on the link page).
  const [termsTicked, setTermsTicked] = useState(false);
  const [terms, setTerms] = useState<{ needed: boolean; updated: string | null }>({ needed: true, updated: null });
  const [askedEmail, setAskedEmail] = useState("");
  const termsHash = useRef<string | undefined>(undefined);
  const termsWaiting = !account && terms.needed && !termsTicked;
  useEffect(() => {
    if (account || !askedEmail) return;
    const ctl = new AbortController();
    fetch(`/api/sender-code?email=${encodeURIComponent(askedEmail)}`, { signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(8000)]) })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { confirmed?: boolean; termsNeeded?: boolean; termsUpdated?: boolean; termsVersion?: string } | null) => {
        if (!d?.confirmed || d.termsNeeded === undefined) return;
        setTerms({ needed: d.termsNeeded, updated: d.termsNeeded && d.termsUpdated ? (d.termsVersion ?? null) : null });
      })
      .catch(() => {});
    return () => ctl.abort();
  }, [account, askedEmail]);
  // The current file has landed and its virus check is running (up to a minute while the scanner wakes).
  const [scanning, setScanning] = useState(false);
  const [id] = useState(releaseId);
  const folderRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<HTMLInputElement>(null);
  const total = items.reduce((s, i) => s + i.file.size, 0);
  const done = items.length > 0 && items.every((i) => i.state === "sent");

  useEffect(() => { onDraft?.(items.length > 0 && !done, running); }, [items.length, done, running, onDraft]);
  const [drag, setDrag] = useState(false);

  async function choose(list: FileList | File[] | null) {
    setError(null);
    const files = [...(list ?? [])].filter(audio);
    if (!files.length) return setError("That folder has no WAV or MP3 files.");
    if (files.length > MAX_RELEASE_TRACKS) return setError(`A folder can have up to ${MAX_RELEASE_TRACKS} tracks.`);
    const big = files.find((f) => f.size > MAX_BYTES);
    if (big) return setError(`"${big.name}" is over 250 MB. Send an MP3 or a smaller WAV.`);
    const size = files.reduce((n, f) => n + f.size, 0);
    if (size > folderBytes) return setError(`That's ${fmtBytes(size)}. ${receiverName} can receive up to ${fmtBytes(folderBytes)} in one folder.`);
    const read = await Promise.all(files.map(async (file) => ({ file, tags: await readTags(file), state: "waiting" as const, progress: 0 })));
    // Track order from the files' own numbers, then by name ("2 Song" before "10 Song").
    read.sort((a, b) => (a.tags.trackNo ?? 99) - (b.tags.trackNo ?? 99) || a.file.name.localeCompare(b.file.name, undefined, { numeric: true }));
    const albums = new Set(read.map((r) => r.tags.album).filter(Boolean));
    const artists = new Set(read.map((r) => r.tags.artist).filter(Boolean));
    setRelease({
      title: albums.size === 1 ? [...albums][0] : "",
      artist: artists.size === 1 ? [...artists][0] : "",
      kind: read.length >= 7 ? "album" : "ep",
    });
    setItems(read);
  }

  const update = (i: number, patch: Partial<Item>) => setItems((all) => all.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const editTags = (i: number, t: Partial<Tags>) => setItems((all) => all.map((it, j) => (j === i ? { ...it, tags: { ...it.tags, ...t } } : it)));

  async function sendAll() {
    if (!release.title.trim()) return setError("Give the folder a name.");
    if (!release.artist.trim()) return setError("Add the artist.");
    if (!account && !who.instagram.trim() && !who.streaming.trim()) return setError("Add your Instagram or a streaming profile.");
    if (genreMode === "same" && !genre) return setError("Choose a genre for the folder, or say each track has its own.");
    if (genreMode === "each") {
      const missing = items.filter((it) => it.state !== "sent" && !it.genre?.trim());
      if (missing.length)
        return setError(
          `Choose a genre for ${missing.length === 1 ? `“${missing[0].tags.title || missing[0].file.name}”` : `${missing.length} tracks: ${missing.map((it) => `“${it.tags.title || it.file.name}”`).join(", ")}`}.`,
        );
    }
    if (!mix) return setError("Choose a mix status.");
    if (!releaseStatus) return setError("Choose a release status.");
    if (!aiUse) return setError("Say whether you used AI to make these tracks.");
    if (!account && (!who.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(who.email))) return setError("Add your name and email.");
    setError(null);
    if (!account) {
      setChecking(true);
      const turnstile = String((formRef.current?.querySelector('[name="cf-turnstile-response"]') as HTMLInputElement | null)?.value ?? "");
      const r = await startEmailCheck(who.email, turnstile);
      setChecking(false);
      if (r === "code") return setWaiting(true);
      if (typeof r === "string") return setError(r);
      keepTerms(r.ready);
    }
    upload();
  }

  function keepTerms(t: TermsState) {
    termsHash.current = t.termsNeeded ? t.termsHash : undefined;
    if (t.termsNeeded !== undefined) setTerms((was) => ({ ...was, needed: t.termsNeeded! }));
  }

  async function upload() {
    setRunning(true);
    setStartedAt(Date.now());
    abort.current = new AbortController();
    let sentCount = items.filter((x) => x.state === "sent").length;
    for (const [i, it] of items.entries()) {
      if (it.state === "sent") continue;
      update(i, { state: "sending", progress: 0, error: undefined });
      const analysis = await analyzeAudio(it.file);
      const r = await uploadTrack(
        handle,
        it.file,
        analysis,
        {
          title: it.tags.title || it.file.name,
          artist: it.tags.artist || release.artist,
          message,
          genre: genreMode === "each" ? it.genre!.trim() : genre,
          release_status: releaseStatus,
          mix_status: mix,
          ai_use: aiUse,
          asAccount: !!account,
          ...(account ? {} : { name: who.name.trim(), email: who.email.trim(), sender_instagram: who.instagram, sender_streaming: who.streaming, terms_tick: termsTicked, terms_hash: termsHash.current }),
          ...(receiverAsksPlay ? { play } : {}),
          release: { id, title: release.title.trim(), artist: release.artist.trim(), kind: release.kind },
          // The folder's tracks share one receipt email, sent once the last one is saved.
          send_size: items.length,
          track_no: it.tags.trackNo ?? i + 1,
          musical_key: it.tags.key,
          isrc: it.tags.isrc,
        },
        (p) => update(i, { progress: p }),
        abort.current.signal,
        undefined,
        { onChecking: setScanning, replaces: it.uploadId, onStarted: (uploadId) => update(i, { uploadId }) },
      );
      if ("error" in r && r.error === CANCELLED) {
        update(i, { state: "waiting", progress: 0 });
        setError(sentCount > 0 ? "Transfer cancelled. Tracks already sent are on the desk; send again to finish the rest." : "Transfer cancelled. Nothing was sent.");
        break;
      }
      update(i, "error" in r ? { state: "failed", error: r.error } : { state: "sent", progress: 1, held: "held" in r });
      if (!("error" in r)) {
        sentCount++;
        // The release's cover rides on its first track that arrives; the desk shows it for the whole folder. A held
        // track has no token yet, so the cover waits for the next one that arrives.
        if ("token" in r && artwork && !artSent.current) {
          artSent.current = true;
          await sendArtwork(r.token, artwork);
        }
      }
    }
    setRunning(false);
  }

  if (done)
    return (
      <div role="status" className="rounded-[14px] border border-line bg-well p-4 text-[13px]">
        <p className="font-semibold text-bone">
          &ldquo;{release.title}&rdquo; ({items.length} tracks) sent to {receiverName}.
        </p>
        <p className="mt-2 text-[12px] text-mute">It arrives as one folder. Each track gets its own receipt and updates.</p>
        {items.some((i) => i.held) && (
          <p className="mt-2 text-[12px] text-mute">
            {items.every((i) => i.held) ? "All" : "Some"} still Preparing… Each one reaches the desk once it&apos;s added, and its receipt
            follows by email.
          </p>
        )}
      </div>
    );

  return (
    <>
    {running && (
      <TransferScreen
        receiverName={receiverName}
        handle={handle}
        callout={callout}
        startedAt={startedAt}
        onCancel={() => abort.current?.abort()}
        checking={scanning}
        files={items.map((it) => ({ name: it.file.name, size: it.file.size, progress: it.progress, state: it.state }))}
      />
    )}
    {waiting && (
      <EmailCode
        email={normalEmail(who.email)}
        receiverName={receiverName}
        sending={[`${release.title} · ${items.length} tracks`]}
        onConfirmed={(t) => {
          setWaiting(false);
          keepTerms(t);
          upload();
        }}
        onCancel={() => setWaiting(false)}
      />
    )}
    <form method="post"
      ref={formRef}
      hidden={waiting || running}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        sendAll();
      }}
    >
      <input ref={folderRef} type="file" className="hidden" onChange={(e) => choose(e.target.files)} {...{ webkitdirectory: "", directory: "" }} />
      <input ref={filesRef} type="file" multiple accept=".wav,.mp3,audio/wav,audio/mpeg" className="hidden" onChange={(e) => choose(e.target.files)} />
      {!items.length && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={async (e) => {
            e.preventDefault();
            setDrag(false);
            // Taken at once (the browser empties a drop after the event), then read; music-software projects are left out.
            choose((await readDrop(entriesOf(e.dataTransfer))).audio);
          }}
          className={`flex flex-col items-center gap-2 rounded-[14px] border-[1.5px] border-dashed p-5 text-center transition-colors motion-reduce:transition-none ${drag ? "border-lime bg-lime/5" : "border-line-2 bg-well"} ${account ? "has-[.btn-lime:focus-visible]:border-mute forced-colors:has-[.btn-lime:focus-visible]:border-[Highlight]" : ""}`}
        >
          <button type="button" disabled={running} onClick={() => folderRef.current?.click()} className={`btn-lime inline-flex min-h-11 items-center gap-2 rounded-[13px] px-5 text-[13px] font-semibold ${account ? "focus-visible:outline-none!" : ""}`}>
            <Icon name="folder" className="size-4" />
            Choose a folder
          </button>
          <p className="text-[12px] text-mute">
            or drag it here ·{" "}
            <button type="button" onClick={() => filesRef.current?.click()} className={`inline-flex min-h-11 items-center font-semibold text-bone underline underline-offset-4 ${account ? "rounded-[9px] border border-transparent px-1.5 focus-visible:border-mute focus-visible:outline-none! forced-colors:focus-visible:border-[Highlight]" : ""}`}>
              pick files
            </button>
          </p>
          <p className="max-w-[46ch] text-[11.5px] text-mute">Up to {MAX_RELEASE_TRACKS} tracks and {fmtBytes(folderBytes)}. Titles, track order, BPM and key are read from your files.</p>
        </div>
      )}

      {items.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
            <label className="block space-y-1.5">
              <span className={FIELD_LABEL}>Folder name<Req /></span>
              <input value={release.title} disabled={running} required onChange={(e) => setRelease((r) => ({ ...r, title: e.target.value }))} maxLength={200} className="input" />
            </label>
            <label className="block space-y-1.5">
              <span className={FIELD_LABEL}>Artist<Req /></span>
              <input value={release.artist} disabled={running} required onChange={(e) => setRelease((r) => ({ ...r, artist: e.target.value }))} maxLength={200} className="input" />
            </label>
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between text-[11.5px] text-mute tnum">
              <span>{items.length} of {MAX_RELEASE_TRACKS} tracks</span>
              <span>
                {fmtBytes(total)} of {fmtBytes(folderBytes)}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-ink-4" role="progressbar" aria-label="Folder size" aria-valuenow={Math.round((total / folderBytes) * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className={`h-full rounded-full ${total > folderBytes ? "bg-danger" : "bg-lime"}`} style={{ width: `${Math.min(100, (total / folderBytes) * 100)}%` }} />
            </div>
          </div>
          <ol className="divide-y divide-line rounded-[13px] border border-line bg-well">
            {items.map((it, i) => (
              <li key={it.file.name + i} className="flex min-h-11 items-center gap-3 px-3 py-2 text-[13px]">
                <span className="w-5 shrink-0 text-right text-mute tnum">{it.tags.trackNo ?? i + 1}</span>
                <span className="min-w-0 flex-1">
                  <input
                    aria-label={`Title for ${it.file.name}`}
                    value={it.tags.title}
                    disabled={running || it.state === "sent"}
                    onChange={(e) => editTags(i, { title: e.target.value })}
                    className="tap-tall w-full bg-transparent text-base font-semibold text-bone outline-none md:text-[13px]"
                  />
                  <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-mute">
                    <span className="truncate">{it.tags.artist || it.file.name}</span>
                    {[it.tags.bpm && `${it.tags.bpm} BPM`, it.tags.key, it.tags.isrc].filter(Boolean).map((c) => (
                      <span key={String(c)} className="tnum">
                        <Chip>{c}</Chip>
                      </span>
                    ))}
                  </span>
                  {genreMode === "each" && (
                    <span className="mt-2 block max-w-xs">
                      <GenrePicker
                        id={`folder-genre-${i}`}
                        genres={genres}
                        value={it.genre ?? ""}
                        onChange={(g) => update(i, { genre: g })}
                        inputClass="input py-1.5"
                        labelClass="sr-only"
                        dropdown
                        name={`Genre for ${it.tags.title || it.file.name}`}
                      />
                    </span>
                  )}
                  {it.error && <span className="block text-xs text-danger">{it.error}</span>}
                </span>
                {!running && it.state !== "sent" && (
                  <button type="button" aria-label={`Remove ${it.tags.title || it.file.name}`} onClick={() => setItems((all) => all.filter((_, j) => j !== i))} className="grid min-h-11 min-w-11 shrink-0 place-items-center text-mute hover:text-bone">
                    ×
                  </button>
                )}
                <span className="shrink-0 text-xs text-mute tnum">
                  {it.state === "sent" ? "Sent" : it.state === "sending" ? `${Math.round(it.progress * 100)}%` : it.state === "failed" ? "Not sent" : fmtBytes(it.file.size)}
                </span>
              </li>
            ))}
          </ol>
          {!account && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className={FIELD_LABEL}>Your name<Req /></span>
                <input value={who.name} onChange={(e) => setWho((w) => ({ ...w, name: e.target.value }))} disabled={running} autoComplete="name" maxLength={100} required className="input" />
              </label>
              <label className="block space-y-1.5">
                <span className={FIELD_LABEL}>Your email<Req /></span>
                <input type="email" value={who.email} onChange={(e) => setWho((w) => ({ ...w, email: e.target.value }))} onBlur={(e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.target.value) && setAskedEmail(normalEmail(e.target.value))} disabled={running} autoComplete="email" maxLength={200} required className="input" />
              </label>
              <fieldset className="space-y-2 sm:col-span-2">
                <legend className={`${FIELD_LABEL} mb-1.5`}>
                  Your profiles<Req /> <span>(at least one)</span>
                </legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className={FIELD_LABEL}>Instagram</span>
                    <input value={who.instagram} onChange={(e) => setWho((w) => ({ ...w, instagram: e.target.value }))} disabled={running} maxLength={2000} placeholder="@yourname" className="input" />
                  </label>
                  <label className="block space-y-1">
                    <span className={FIELD_LABEL}>Streaming profile</span>
                    <input value={who.streaming} onChange={(e) => setWho((w) => ({ ...w, streaming: e.target.value }))} disabled={running} inputMode="url" maxLength={2000} placeholder="open.spotify.com/artist/…" className="input" />
                  </label>
                </div>
                <span className="block text-[11.5px] text-mute">Spotify, Apple Music, SoundCloud, Beatport, Bandcamp, YouTube or TikTok. Helps {receiverName} know who you are.</span>
              </fieldset>
            </div>
          )}
          <fieldset className="space-y-2.5" disabled={running}>
            <legend className={`${FIELD_LABEL} mb-1.5`}>
              Genre<Req />
            </legend>
            <div role="group" aria-label="How the genre applies" className={`${SEG} flex w-full sm:inline-flex sm:w-auto`}>
              {(
                [
                  ["same", "One genre for all tracks"],
                  ["each", "Each track has its own"],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={genreMode === m}
                  onClick={() => {
                    // Switching to per-track starts each track on the folder's genre, so only the different ones need changing.
                    if (m === "each" && genre) setItems((all) => all.map((it) => (it.genre ? it : { ...it, genre })));
                    setGenreMode(m);
                  }}
                  className={`tap-tall flex-1 sm:flex-none ${segTab(genreMode === m)}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {genreMode === "same" ? (
              <GenrePicker id="folder-genre" genres={genres} value={genre} onChange={setGenre} inputClass="input" labelClass="sr-only" />
            ) : (
              <p className="text-[11.5px] text-mute">Choose a genre on each track above.</p>
            )}
          </fieldset>
          <Choice id="folder-mix" name="folder_mix" label="Mix status" value={mix} onChange={setMix} options={MIX_CHOICES} disabled={running} />
          <Choice id="folder-release" name="folder_release" label="Release status" value={releaseStatus} onChange={setReleaseStatus} options={RELEASE_CHOICES} disabled={running} />
          <Choice id="folder-ai" name="folder_ai" label="Made with AI?" value={aiUse} onChange={setAiUse} options={AI_CHOICES} help={AI_HELP} disabled={running} />
          <label className="block space-y-1.5">
            <span className={FIELD_LABEL}>Message (optional, sent with the release)</span>
            <textarea value={message} onChange={(e) => setMessage(e.target.value)} disabled={running} rows={3} maxLength={2000} className="input resize-y" />
          </label>
          {trackArt && (
            <label className="block space-y-1.5">
              <span className={FIELD_LABEL}>Artwork (optional)</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" disabled={running} onChange={(e) => setArtwork(e.target.files?.[0] ?? null)} className="input file:mr-3 file:rounded file:border-0 file:bg-ink-3 file:px-3 file:py-1 file:text-bone" />
              <span className="block text-xs text-mute">One cover for the whole release. JPG, PNG or WebP, up to 25 MB. Sent at full quality.</span>
            </label>
          )}
          {receiverAsksPlay && (
            <Choice id="folder-play" name="play" label="Sending to a label" value={play} onChange={setPlay} options={PLAY_CHOICES} help={playHelp(play, receiverName)} disabled={running} />
          )}
        </>
      )}

      <FormError>{error}</FormError>
      {items.length > 0 && !account && <Turnstile action="send" siteKey={botCheckKey} />}
      {items.length > 0 && (
        <p className="text-[11.5px] leading-[1.45] text-mute">
          <span className="text-danger">*</span> Required. By sending you confirm you own or control these tracks, your answer about AI is accurate, and you&apos;re 18 or over.{" "}
          <a href="/terms" target="_blank" rel="noopener" className="underline underline-offset-4">Terms</a>
        </p>
      )}
      {items.length > 0 && !account && terms.needed && <TermsTick checked={termsTicked} onChange={setTermsTicked} updated={terms.updated} hash={null} />}
      {items.length > 0 && (
        <button type="submit" disabled={running || checking || termsWaiting} className="btn-lime inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-[13px] text-[13px] font-semibold">
          <Icon name="send" className="size-4" />
          {checking ? "Checking your email…" : running ? "Sending…" : items.some((i) => i.state === "failed") ? "Retry the failed tracks" : `Send folder (${items.length} tracks)`}
        </button>
      )}
    </form>
    </>
  );
}

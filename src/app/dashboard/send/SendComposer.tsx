"use client";

import { useCallback, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/Dialog";
import { fmtBytes } from "@/lib/format";
import { clearShared, sharedFiles, type SharedFile } from "@/lib/native-share";
import { SubmitForm, type SentTrack } from "../../[handle]/SubmitForm";
import { useOriginals } from "./OriginalFiles";
import { SendResult, type Result } from "./SendResult";
import { FolderSend } from "./FolderSend";
import { SendModeTabs } from "../../[handle]/SendModes";
import { CuePoint } from "@/components/CuePoint";
import { ProfileLinks } from "@/components/ProfileLinks";
import { lookupReceiver, type ReceiverLookup } from "../actions/desk";
import { CARD, Cover, initials } from "@/components/Kit";
import { SendTabs, SentToBefore, type SentBefore } from "./SendLists";

type Found = Extract<ReceiverLookup, { found: true }>;

/** "Open until 30 Nov" from the brief becomes "closes 30 Nov" in the header lines. */
function closesLine(f: Found) {
  const d = f.brief.find((b) => b.k === "Deadline")?.v;
  return d?.startsWith("Open until ") ? `closes ${d.slice("Open until ".length)}` : null;
}
/** "Receiving for Night set · closes 30 Nov", or whichever half there is. */
function receivingLine(f: Found) {
  return [f.collection && `Receiving for ${f.collection}`, closesLine(f)].filter(Boolean).join(" · ");
}

function Avatar({ f, size }: { f: Found; size: number }) {
  return f.photo ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={f.photo} alt="" width={size} height={size} style={{ width: size, height: size }} className="shrink-0 rounded-[12px] object-cover" />
  ) : (
    <Cover text={initials(f.name)} size={size >= 44 ? "size-11" : "size-9"} />
  );
}

function Brief({ recipient }: { recipient: Found }) {
  return recipient.brief.some((b) => b.k !== "Deadline") && (
    <div className="flex flex-col gap-1.5 border-t border-line pt-3">
      <p className="text-[12px] font-semibold text-bone">What {recipient.name} is looking for</p>
      <dl className="flex flex-col gap-1 text-[12.5px]">
        {recipient.brief
          .filter((b) => b.k !== "Deadline")
          .map((b) => (
            <div key={b.k} className="flex gap-2">
              <dt className="w-16 shrink-0 text-mute">{b.k}</dt>
              <dd className="min-w-0 text-bone">{b.v}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

export function SendComposer({ account, initial, before, ownDesk }: {
  account: { name: string; email: string }; initial: string; before: SentBefore[]; ownDesk: boolean;
}) {
  const originals = useOriginals();
  const router = useRouter();
  const [ask, confirmDraft] = useConfirm();
  const draft = useRef(false);
  const [uploading, setUploading] = useState(false);
  const reportDraft = useCallback((active: boolean, busy: boolean) => {
    draft.current = active;
    setUploading(busy);
  }, []);
  async function replaceDraft() {
    if (uploading) return false;
    if (!draft.current) return true;
    const proceed = await ask({
      title: "Leave this draft?",
      body: "You’ll need to choose your files again. Tracks already sent stay sent.",
      confirmLabel: "Leave draft",
      danger: true,
    });
    if (proceed) draft.current = false;
    return proceed;
  }
  const [query, setQuery] = useState(initial);
  const term = query.trim().toLowerCase();
  const handle = /^[a-z0-9_-]{1,30}$/.test(term) ? term : "";
  const matches = before.filter(({ handle, name }) => handle.includes(term) || name.toLowerCase().includes(term));
  // Recent, Return and direct links open the upload form only after the recipient accepts submissions.
  const [step, setStep] = useState<"pick" | "form">(initial ? "form" : "pick");
  const [mode, setMode] = useState<"tracks" | "folder">("tracks");
  // What the last send ended as. Kept only here: it goes when they leave, send another or pick someone else.
  const [result, setResult] = useState<Result | null>(null);
  // The lookup's answer, kept with the link name it was for: a newer name shows nothing until its own answer arrives.
  const [lookup, setLookup] = useState<{ handle: string; found: ReceiverLookup } | null>(null);
  const found = lookup && lookup.handle === handle ? lookup.found : null;
  const person = found?.found ? found : null;
  const [pending, start] = useTransition();
  // In the app: files shared in from another app, waiting to be sent.
  const [shared, setShared] = useState<SharedFile[]>([]);
  const [sharedReady, setSharedReady] = useState<File[] | undefined>(undefined);
  const field = useRef<HTMLInputElement | null>(null);
  const focusField = useRef(false);
  const slim = useRef<HTMLDivElement | null>(null);
  const focusSlim = useRef(false);
  const sending = step === "form" && person?.accepting ? person : null;

  useEffect(() => {
    sharedFiles().then((list) => {
      if (!list.length) return;
      setShared(list);
      setSharedReady(list.map((s) => s.file));
      setMode("tracks");
    });
  }, []);
  const dropShared = useCallback(() => {
    clearShared(shared.map((s) => s.id));
    setShared([]);
    setSharedReady(undefined);
  }, [shared]);

  useEffect(() => {
    const h = handle;
    if (!h) return;
    let current = true;
    const t = setTimeout(() => start(async () => {
      const result = await lookupReceiver(h);
      if (current) setLookup({ handle: h, found: result });
    }), 300);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [handle]);

  // "Change" puts the field back, empty, with the cursor in it.
  // "Add tracks" hands focus to who it's going to, so keyboard and screen-reader users land on the form, not the page top.
  useEffect(() => {
    if (step === "pick" && focusField.current) {
      focusField.current = false;
      field.current?.focus();
    }
    if (sending && focusSlim.current) {
      focusSlim.current = false;
      slim.current?.focus();
    }
  }, [step, sending, result]);

  // A selection still needs a positive, accepting lookup for that exact handle.
  const pick = (h: string) => {
    focusSlim.current = true;
    setMode("tracks");
    setQuery(h);
    setStep("form");
  };
  const go = (e: FormEvent) => {
    e.preventDefault();
    if (handle) pick(handle);
    else if (matches.length === 1 && term) pick(matches[0].handle);
  };
  const change = async () => {
    if (!(await replaceDraft())) return;
    setMode("tracks");
    focusField.current = true;
    setQuery("");
    setLookup(null);
    setStep("pick");
  };

  const sent = (receiver: string, tracks: SentTrack[], artFailed: boolean) => {
    originals?.remember(tracks.flatMap(({ href, file }) => (href ? [{ href, file }] : [])));
    if (shared.length) dropShared();
    setResult({ receiver, artFailed, tracks: tracks.map(({ id, title, href }) => ({ id, title, href })) });
    setQuery("");
    setLookup(null);
    setStep("pick");
  };

  const error = !pending && found && !found.found && !matches.length ? found.reason :
    term && !handle && !matches.length ? "Enter a username or FloorTest link." : "";

  return (
    <div className="mx-auto w-full min-w-0 max-w-[590px]">
      <SendTabs sent={false} disabled={uploading} openSent={async () => {
        if (await replaceDraft()) router.push("/dashboard/send?all=1");
      }} />
      {confirmDraft}
      <div className="flex min-w-0 flex-col gap-4">
        {shared.length > 0 && (
          <div role="status" className="flex items-start justify-between gap-3 rounded-[14px] border border-lime/40 bg-lime/5 px-3.5 py-3 text-[13px]">
            <span className="min-w-0">
              <span className="block font-semibold text-bone">Shared to FloorTest</span>
              {shared.map((s) => (
                <span key={s.id} className="block truncate text-[11.5px] text-mute">
                  {s.file.name} · {fmtBytes(s.file.size)}
                </span>
              ))}
              <span className="mt-1 block text-[11.5px] text-mute">{sending ? "It's in the form below." : "Who's it for? Add their link name."}</span>
            </span>
            <button type="button" onClick={dropShared} className="inline-flex min-h-11 shrink-0 items-center rounded-[11px] border border-line bg-well px-3 text-[12.5px] font-semibold text-bone hover:bg-ink-4">
              Remove
            </button>
          </div>
        )}

        {result ? (
          <SendResult result={result} inSent={!!originals} onAnother={() => {
            focusField.current = true;
            setResult(null);
          }} />
        ) : sending ? (
          <>
            <h1 className="sr-only">Send music to {sending.name}</h1>
            {/* Who it's going to, slim, with the way back to the field. */}
            <div ref={slim} tabIndex={-1} className="flex min-w-0 items-center gap-3 outline-none">
              <Avatar f={sending} size={44} />
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[14px] font-semibold text-bone">{sending.name}</span>
                  {sending.verified && <CuePoint size={16} label="Verified by FloorTest: this account controls the linked profile" />}
                </p>
                <p className="truncate text-[13px] text-mute">/{sending.handle}</p>
                {receivingLine(sending) && <p className="truncate text-[11.5px] text-mute">{receivingLine(sending).replace(/^Receiving for /, "")}</p>}
              </div>
              <button type="button" disabled={uploading} onClick={change} className="inline-flex min-h-11 shrink-0 items-center rounded-[11px] px-2.5 text-[13px] font-semibold text-mute underline-offset-4 hover:text-bone hover:underline">
                Change
              </button>
            </div>
            <Brief recipient={sending} />
            <section key={sending.handle} aria-label={`Your track for ${sending.name}`} className="flex min-w-0 flex-col gap-3">
              {!uploading && sending.folderBytes > 0 && <SendModeTabs mode={mode} setMode={async (next) => {
                if (next !== mode && await replaceDraft()) setMode(next);
              }} />}
              {sending.folderBytes > 0 && mode === "folder" ? (
                <FolderSend onDraft={reportDraft} handle={sending.handle} receiverName={sending.name} genres={sending.genres} folderBytes={sending.folderBytes} account={account} trackArt={sending.trackArt} receiverAsksPlay={sending.asksPlay} />
              ) : (
                <SubmitForm onDraft={reportDraft} handle={sending.handle} receiverName={sending.name} genres={sending.genres} account={account} trackArt={sending.trackArt} receiverAsksPlay={sending.asksPlay} initialFiles={sharedReady} onSent={(tracks, artFailed) => sent(sending.name, tracks, artFailed)} />
              )}
            </section>
          </>
        ) : (
          <>
            <form method="post" onSubmit={go} noValidate className="flex flex-col gap-3">
              <h1 className="text-[26px] font-semibold tracking-[-0.035em] text-bone">
                <label htmlFor="send-to">Send to</label>
              </h1>
              <div className="flex min-h-[54px] items-center rounded-[14px] border border-line bg-card px-3.5 transition-colors focus-within:border-mute motion-reduce:transition-none forced-colors:focus-within:border-[Highlight]">
                <label htmlFor="send-to" className="shrink-0 cursor-text text-base text-mute select-none">floortest.app/</label>
                <input
                  id="send-to"
                  ref={field}
                  value={query}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const value = raw.replace(/^\s*(?:https?:\/\/)?(?:www\.)?floortest\.app\//i, "");
                    const next = value === raw ? raw.replace(/^@/, "") : value.split(/[?#]/)[0].replace(/\/+$/, "");
                    if (next.trim().toLowerCase() !== term) setLookup(null);
                    setQuery(next);
                    focusSlim.current = false;
                    setStep("pick");
                  }}
                  placeholder="username"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="go"
                  aria-invalid={!!error || undefined}
                  aria-describedby="send-to-status"
                  className="min-w-0 flex-1 bg-transparent py-2 text-base text-bone focus-visible:outline-none! placeholder:text-faint"
                />
              </div>
              <div id="send-to-status" className="px-1 text-[13px] empty:hidden" aria-live="polite">
                {pending && <span className="text-mute">Looking…</span>}
                {!!error && (
                  <span role="alert" className="text-danger">
                    {error}
                  </span>
                )}
              </div>
            </form>

            {!person && <SentToBefore people={matches} onPick={pick} searching={!!term} ownDesk={ownDesk} />}
            {!term && originals && before.length > 0 && (
              <button type="button" className="inline-flex min-h-11 w-fit items-center px-1 text-sm font-semibold text-mute hover:text-bone"
                onClick={() => router.push("/dashboard/send?people=1")}>
                People you’ve sent to
              </button>
            )}
            {person && (
              <section
                key={person.handle}
                aria-label={`Send music to ${person.name}`}
                className={`${CARD} flex min-w-0 flex-col gap-3 p-3.5 starting:opacity-0 motion-safe:starting:translate-y-1 transition-[opacity,translate] duration-200 ease-[var(--ease-out)]`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar f={person} size={44} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[11.5px] text-mute">Send music to</p>
                    <p className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[15px] font-semibold text-bone">{person.name}</span>
                      {/* FloorTest's own verified mark, the Cue Point tick (owner, 30 Oct: not a text chip). */}
                      {person.verified && <CuePoint size={16} label="Verified by FloorTest: this account controls the linked profile" />}
                    </p>
                    {person.accepting && receivingLine(person) ? (
                      <p className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-mute">
                        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-lime" />
                        <span className="truncate">{receivingLine(person)}</span>
                      </p>
                    ) : (
                      person.roleLine && <p className="truncate text-[11.5px] text-mute">{person.roleLine}</p>
                    )}
                  </div>
                </div>
                {person.links.length > 0 && <ProfileLinks links={person.links} size={18} />}
                {person.accepting ? (
                  <>
                    <Brief recipient={person} />
                    {/* On phones the button stays above the player and menu (globals.css [data-send-bar]). */}
                    <div data-send-bar className="max-md:sticky max-md:bottom-0 max-md:z-10 min-[1180px]:self-start">
                      <button type="button" onClick={() => {
                          focusSlim.current = true;
                          setStep("form");
                        }} className="btn-lime min-h-12 w-full rounded-[14px] px-6 text-[15px] font-bold min-[1180px]:w-auto">
                        Add tracks for {person.name}
                      </button>
                    </div>
                  </>
                ) : (
                  // Paused, closed or full: their words, no form and no button.
                  <div role="status" className="flex flex-col gap-2 border-t border-line pt-3 text-[13px]">
                    <p className="font-semibold text-bone">{person.reason}</p>
                    {person.note && <p className="whitespace-pre-wrap border-l-2 border-lime pl-3 text-mute">{person.note}</p>}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

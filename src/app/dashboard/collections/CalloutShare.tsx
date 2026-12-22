"use client";

import { linkShared } from "../link-shared";
import { useEffect, useId, useRef, useState } from "react";
import { useModalDialog } from "@/components/Dialog";
import { Icon } from "@/components/Kit";
import { useToast, useToastHost } from "@/components/Toast";
import { GHOST_TALL, LIME } from "../kitButtons";
import { isAppUserAgent } from "@/lib/app-ua";
import { cardCaption, cardProblem, clipNote, NOTE_MAX, noteLength, saveCardVia, type CardFormat } from "./callout-card";

const CARD_TIMEOUT_MS = 20_000;
const FORMATS: { id: CardFormat; label: string; aspect: string }[] = [
  { id: "story", label: "Story", aspect: "aspect-[9/16]" },
  { id: "square", label: "Square", aspect: "aspect-square" },
];

type Card =
  | { status: "loading" }
  | { status: "ready"; file: File; url: string; canShare: boolean; saveVia: "share" | "download" }
  | { status: "problem"; message: string; canRetry: boolean };

/**
 * Share a callout as an image for a story or a feed. The image is fetched when the sheet opens, not on the Share tap:
 * phones only allow navigator.share straight after a tap, and waiting on the network first loses that.
 */
export function CalloutShare({
  collectionId,
  collectionName,
  link,
  trigger,
}: {
  collectionId: number;
  collectionName: string;
  link: string;
  /** A different button to open the sheet, such as the link row's Share icon. Defaults to a full-width "Share as a card". */
  trigger?: { label: string; className: string; content: React.ReactNode };
}) {
  const toast = useToast();
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<CardFormat>("story");
  const [cards, setCards] = useState<Partial<Record<CardFormat, Card>>>({});
  // What's typed, and what the cards on screen were made with. Never saved: it goes to the card route and is gone.
  const [note, setNote] = useState("");
  const [applied, setApplied] = useState("");
  const noteId = useId();
  // Read when the sheet opens, so the server and the browser render the same thing.
  const [canShareLink, setCanShareLink] = useState(false);
  // Each opening of the sheet gets a number, so a card that arrives after the sheet closed is dropped.
  const opening = useRef(0);
  const imageUrls = useRef(new Set<string>());

  const releaseImages = () => {
    opening.current += 1;
    for (const url of imageUrls.current) URL.revokeObjectURL(url);
    imageUrls.current.clear();
  };
  // Leaving the page with the sheet open never reaches close().
  useEffect(() => releaseImages, []);

  const close = () => {
    releaseImages();
    setCards({});
    setNote("");
    setApplied("");
    setFormat("story");
    setOpen(false);
  };
  const { modalProps } = useModalDialog(open, close);
  const toastHost = useToastHost();

  async function load(f: CardFormat, words = applied) {
    const started = opening.current;
    const put = (card: Card) => {
      if (started === opening.current) setCards((c) => ({ ...c, [f]: card }));
    };
    put({ status: "loading" });
    try {
      // POST so the note travels in the body, never in the address.
      const res = await fetch(`/api/callout-card/${collectionId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: f, note: words }),
        signal: AbortSignal.timeout(CARD_TIMEOUT_MS),
      });
      if (!res.ok) {
        const reason = res.status === 409 ? ((await res.json().catch(() => null)) as { reason?: string } | null)?.reason ?? null : null;
        put({ status: "problem", ...cardProblem(res.status, reason, res.headers.get("Retry-After")) });
        return;
      }
      const file = new File([await res.blob()], `floortest-callout-${f}.png`, { type: "image/png" });
      if (started !== opening.current) return;
      const url = URL.createObjectURL(file);
      imageUrls.current.add(url);
      const canShare = !!navigator.canShare?.({ files: [file] });
      put({ status: "ready", file, url, canShare, saveVia: saveCardVia({ inApp: isAppUserAgent(navigator.userAgent), canShare }) });
    } catch {
      put({ status: "problem", ...cardProblem(0, null, null) });
    }
  }

  function start() {
    setCanShareLink(typeof navigator.share === "function");
    setOpen(true);
    void load("story");
  }
  function addNote(e: React.FormEvent) {
    e.preventDefault();
    const words = note.trim();
    if (words === applied) return;
    releaseImages();
    setCards({});
    setApplied(words);
    void load(format, words);
  }
  function choose(f: CardFormat) {
    setFormat(f);
    if (!cards[f]) void load(f);
  }

  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      linkShared();
      toast.show({ message: done });
    } catch {
      toast.show({ message: "Couldn't copy. Try again.", tone: "error" });
    }
  }
  async function share(file: File, inApp = false) {
    try {
      // Files only: some apps drop the image when text comes with it. The caption has its own button.
      await navigator.share({ files: [file] });
      linkShared();
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast.show({ message: inApp ? "Couldn't open the share sheet. Try again." : "Couldn't share. Save the image instead.", tone: "error" });
    }
  }

  async function shareLink() {
    try {
      await navigator.share({ title: "Send me your music", url: link });
      linkShared();
    } catch {
      // Closing the share sheet isn't an error worth saying anything about.
    }
  }

  const card = cards[format] ?? { status: "loading" as const };
  const aspect = FORMATS.find((x) => x.id === format)?.aspect;

  return (
    <>
      {trigger ? (
        <button type="button" onClick={start} aria-haspopup="dialog" aria-label={trigger.label} className={trigger.className}>
          {trigger.content}
        </button>
      ) : (
        <button type="button" onClick={start} aria-haspopup="dialog" className={`${GHOST_TALL} w-full`}>
          <Icon name="share" className="size-4" />
          Share as a card
        </button>
      )}
      <dialog
        {...modalProps}
        aria-labelledby={headingId}
        className="m-0 mt-auto max-h-[92dvh] w-full max-w-none rounded-t-[22px] border border-b-0 border-line bg-card p-0 text-bone backdrop:bg-black/55 sm:m-auto sm:max-w-md sm:rounded-[22px] sm:border-b"
      >
        {open && (
          <div className="flex flex-col gap-3 px-4 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between gap-2">
              <h2 id={headingId} className="min-w-0 truncate text-[15px] font-semibold">
                Share {collectionName}
              </h2>
              <button type="button" onClick={close} aria-label="Close" className="grid size-11 shrink-0 place-items-center rounded-xl text-mute">
                <Icon name="x" className="size-5" />
              </button>
            </div>
            {/* Messages sit under the title and end where the card does, clear of Close and of the buttons below. */}
            <div>
              <div ref={toastHost} data-dialog-toasts className="has-[[data-toast]]:mb-3" />
              <div className="flex flex-col gap-3">
                <div role="group" aria-label="Card size" className="grid grid-cols-2 gap-2">
                  {FORMATS.map((x) => (
                    <button key={x.id} type="button" aria-pressed={format === x.id} onClick={() => choose(x.id)} className={`${GHOST_TALL} ${format === x.id ? "border-lime/40 text-lime" : ""}`}>
                      {x.label}
                    </button>
                  ))}
                </div>
                <form method="post" onSubmit={addNote} className="flex flex-col gap-1.5">
                  <label htmlFor={noteId} className="text-[13px] text-mute">
                    Your words on the card (optional)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id={noteId}
                      type="text"
                      value={note}
                      onChange={(e) => setNote(clipNote(e.target.value))}
                      placeholder="Warm-up house, out on Friday"
                      enterKeyHint="done"
                      autoComplete="off"
                      aria-describedby={`${noteId}-count`}
                      className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-well px-3 text-[16px] text-bone placeholder:text-mute/70 focus:border-lime/50 focus:outline-none"
                    />
                    <button type="submit" disabled={note.trim() === applied} className={`${GHOST_TALL} shrink-0 disabled:opacity-40`}>
                      {applied && !note.trim() ? "Remove" : "Add to card"}
                    </button>
                  </div>
                  <p id={`${noteId}-count`} className="flex justify-between text-[12px] text-mute">
                    <span>Emoji don&apos;t print on the card.</span>
                    <span aria-live="polite">
                      {noteLength(note)}/{NOTE_MAX}
                    </span>
                  </p>
                </form>
                <div aria-live="polite" className="flex justify-center">
                  {card.status === "problem" ? (
                    <div className="flex w-full flex-col items-start gap-3 rounded-xl border border-line bg-well p-3">
                      <p className="text-[13px] leading-5 text-bone">{card.message}</p>
                      {card.canRetry && (
                        <button type="button" onClick={() => void load(format)} className={GHOST_TALL}>
                          Try again
                        </button>
                      )}
                    </div>
                  ) : card.status === "ready" ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a generated image held in the browser; Next's optimizer can't read blob URLs
                    <img src={card.url} alt={`${format === "story" ? "Story" : "Square"} card for ${collectionName}`} className={`${aspect} max-h-[50dvh] rounded-xl border border-line`} />
                  ) : (
                    <div role="status" aria-label="Making your card" className={`${aspect} h-[50dvh] max-w-full animate-pulse rounded-xl bg-well`} />
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              {card.status === "ready" && (
                <>
                  {card.saveVia === "share" ? (
                    // Inside the app one sheet does both (its Save Image puts the card in Photos): one button, not two.
                    <button type="button" onClick={() => void share(card.file, true)} className={`${LIME} w-full`}>
                      Save or share
                    </button>
                  ) : (
                    <>
                      {card.canShare && (
                        <button type="button" onClick={() => void share(card.file)} className={`${LIME} w-full`}>
                          Share image
                        </button>
                      )}
                      <a href={card.url} download={card.file.name} className={card.canShare ? `${GHOST_TALL} w-full` : `${LIME} inline-flex w-full items-center justify-center`}>
                        Save image
                      </a>
                    </>
                  )}
                </>
              )}
              {/* The plain link works whatever happens to the card. */}
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => void copy(cardCaption(collectionName, link), "Caption copied.")} className={GHOST_TALL}>
                  Copy caption
                </button>
                <button type="button" onClick={() => void copy(link, "Link copied.")} className={GHOST_TALL}>
                  Copy link
                </button>
              </div>
              {canShareLink && (
                <button type="button" onClick={() => void shareLink()} className={`${GHOST_TALL} w-full`}>
                  Share link only
                </button>
              )}
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

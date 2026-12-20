"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { quickSearch, type SearchHit } from "../actions/desk";
import { DESK_EYE, DESK_ICON_BUTTON, DESK_LINK, DeskIcon, deskInitials } from "../DeskLook";

/** The pause after a key before the search runs, so a word is one search and not five. */
const WAIT_MS = 140;

type Kind = SearchHit["kind"];
const FILTERS: { kind: Kind; label: string }[] = [
  { kind: "track", label: "Tracks" },
  { kind: "contact", label: "Contacts" },
];

/** A track's hit is "Artist - Title". The first " - " divides them. */
const trackWords = (title: string) => {
  const at = title.indexOf(" - ");
  return at < 0 ? { name: title, artist: "" } : { name: title.slice(at + 3), artist: title.slice(0, at) };
};

/** The field, the two filters and what was found. `empty`: nothing has been sent to this desk. */
export function SearchDesk({ empty }: { empty: boolean }) {
  const [text, setText] = useState("");
  const [only, setOnly] = useState<Kind | null>(null);
  // The words the hits belong to, so "No results" never shows for words still being looked up.
  const [found, setFound] = useState<{ words: string; hits: SearchHit[]; failed: boolean }>({ words: "", hits: [], failed: false });
  const input = useRef<HTMLInputElement>(null);
  const words = text.trim();

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    if (!words) return;
    let stale = false;
    const t = setTimeout(async () => {
      const hits = await quickSearch(words).catch(() => null);
      if (!stale) setFound({ words, hits: hits ?? [], failed: hits === null });
    }, WAIT_MS);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [words]);

  const hits = words ? found.hits : [];
  const tracks = only === "contact" ? [] : hits.filter((h) => h.kind === "track");
  const contacts = only === "track" ? [] : hits.filter((h) => h.kind === "contact");
  const nothing = !!words && found.words === words && !found.failed && !tracks.length && !contacts.length;

  return (
    <>
      <div className="mx-auto flex max-w-[720px] items-center gap-1">
        <Link href="/dashboard/floor" aria-label="Back to the Floor" className={`${DESK_ICON_BUTTON} -ml-2.5`}>
          <DeskIcon name="back" className="size-6" />
        </Link>
        <div role="search" className="flex min-h-[52px] min-w-0 flex-1 items-center gap-2.5 rounded-[10px] bg-ink-4 pl-3.5 pr-1.5">
          <DeskIcon name="search" className="size-5 text-mute" />
          {/* The box around the field shows the focus ring (globals.css looks for outline-none), so the field has none. */}
          <input
            ref={input}
            type="text"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={100}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Search tracks and contacts"
            placeholder="Search tracks and contacts"
            className="h-[52px] min-w-0 flex-1 bg-transparent text-[16px] text-bone outline-none outline-none! placeholder:text-mute"
          />
          {text && (
            <button
              type="button"
              onClick={() => {
                setText("");
                input.current?.focus();
              }}
              aria-label="Clear"
              className={DESK_ICON_BUTTON}
            >
              <DeskIcon name="x" className="size-[18px]" />
            </button>
          )}
        </div>
      </div>

      <div role="group" aria-label="Show" className="mx-auto mb-[22px] mt-3 flex max-w-[720px] gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.kind}
            type="button"
            aria-pressed={only === f.kind}
            onClick={() => setOnly(only === f.kind ? null : f.kind)}
            className={`min-h-11 rounded-xl border px-4 text-[15px] font-semibold transition-colors ${only === f.kind ? "border-transparent bg-(--desk-pri) text-(--desk-on-pri)" : "border-line text-bone hover:bg-ink-4"}`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {!words && empty && <p className="py-[60px] text-center text-mute">Tracks people send you show up here.</p>}
      <div role="status">
        {nothing && (
          <p className="break-words py-10 text-center text-mute">
            No results for “{words}”. Check the spelling, or try an artist or sender.
          </p>
        )}
      </div>

      {contacts.length > 0 && (
        <section aria-labelledby="found-contacts" className="mb-[26px]">
          <h2 id="found-contacts" className={`${DESK_EYE} mb-2.5`}>
            Contacts
          </h2>
          <ul className="flex flex-wrap gap-4">
            {contacts.map((c) => (
              <li key={c.id}>
                <Link href={c.href} className="flex w-[92px] flex-col items-center gap-2 text-center text-[14px]">
                  <span aria-hidden className="grid size-[76px] place-items-center rounded-full bg-ink-4 text-[24px] font-bold">
                    {deskInitials(c.title)}
                  </span>
                  <span className="line-clamp-2 w-full break-words">{c.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tracks.length > 0 && (
        <section aria-labelledby="found-tracks">
          <h2 id="found-tracks" className={`${DESK_EYE} mb-2.5`}>
            Tracks
          </h2>
          <ul className="grid grid-cols-2 gap-4 tab:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {tracks.map((h) => {
              const t = trackWords(h.title);
              return (
                <li key={h.id} className="min-w-0">
                  <Link href={h.href} className="block rounded-xl">
                    {/* The search doesn't carry covers, so a tile shows the track's letters. */}
                    <span aria-hidden className="grid aspect-square w-full place-items-center rounded-xl border border-line bg-card text-[32px] font-bold text-faint">
                      {deskInitials(t.name)}
                    </span>
                    <span className="mt-2 block truncate text-[15px] font-semibold">{t.name}</span>
                    {t.artist && <span className="block truncate text-[14px] text-mute">{t.artist}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Every match, on the pages that hold them all (the search above stops at a few). */}
      {words && (
        <div className="mt-6 flex flex-col items-start">
          {only !== "contact" && (
            <Link href={`/dashboard/review?q=${encodeURIComponent(words)}`} className={`${DESK_LINK} max-w-full break-all`}>
              Search submissions for “{words}”
            </Link>
          )}
          {only !== "track" && (
            <Link href={`/dashboard/contacts?q=${encodeURIComponent(words)}`} className={`${DESK_LINK} max-w-full break-all`}>
              Search contacts for “{words}”
            </Link>
          )}
        </div>
      )}
    </>
  );
}

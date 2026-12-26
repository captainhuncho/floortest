"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { SentList, type SentRow } from "../../sent/[token]/SentList";
import { PlayIcon, usePlayer } from "@/components/Player";
import { fmtTime } from "@/lib/format";
import { canPreviewOriginal } from "../actions/desk";

type Original = { href: string; file: File };

type Originals = {
  scope: string;
  files: Map<string, File>;
  remember: (items: Original[]) => void;
};
const OriginalsContext = createContext<Originals | null>(null);
export const useOriginals = () => useContext(OriginalsContext);

export function OriginalFiles({ children, scope }: { children: React.ReactNode; scope: string }) {
  const [files, setFiles] = useState(() => new Map<string, File>());
  function remember(items: Original[]) {
    setFiles((previous) => {
      const next = new Map(previous);
      for (const { href, file } of items) next.set(href, file);
      // Match the Sent history limit. Never persist a file or copy it to the desk.
      return new Map(Array.from(next).slice(-200));
    });
  }
  return <OriginalsContext.Provider value={{ files, scope, remember }}>{children}</OriginalsContext.Provider>;
}

export function PersonalSentList({ rows, now }: { rows: SentRow[]; now: number }) {
  return <SentList rows={rows} now={now} preview={(row) => <OriginalPreview href={row.href} title={row.title} />} />;
}

export function OriginalPreview({ href, title }: { href: string; title: string }) {
  const originals = useOriginals();
  const file = originals?.files.get(href);
  if (!originals || !file) return null;
  return <Preview file={file} title={title} href={href} scope={originals.scope} />;
}

function Preview({ file, href, title, scope }: { file: File; href: string; title: string; scope: string }) {
  const { playing: deskPlaying, toggle: toggleDesk } = usePlayer();
  const audio = useRef<HTMLAudioElement>(null);
  const request = useRef(0);
  const [state, setState] = useState<"idle" | "checking" | "playing" | "failed">("idle");
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);

  useEffect(() => {
    const player = audio.current!;
    const generation = request;
    function stop() {
      request.current++;
      player.pause();
      setState("idle");
    }
    function otherPlayer(event: Event) {
      if (event.target !== player) stop();
    }
    document.addEventListener("play", otherPlayer, true);
    document.addEventListener("visibilitychange", stop);
    window.addEventListener("pagehide", stop);
    return () => {
      generation.current++;
      document.removeEventListener("play", otherPlayer, true);
      document.removeEventListener("visibilitychange", stop);
      window.removeEventListener("pagehide", stop);
      player.pause();
      if (player.src) URL.revokeObjectURL(player.src);
      player.removeAttribute("src");
      player.load();
    };
  }, [file]);

  useEffect(() => {
    if (deskPlaying) audio.current?.pause();
  }, [deskPlaying]);

  async function toggle() {
    const player = audio.current!;
    const attempt = ++request.current;
    if (state === "checking" || state === "playing") {
      player.pause();
      setState("idle");
      return;
    }
    if (deskPlaying) toggleDesk();
    setState("checking");
    try {
      const allowed = await canPreviewOriginal(scope, href);
      if (attempt !== request.current || document.hidden) return;
      if (!allowed) return setState("failed");
      if (!player.src) player.src = URL.createObjectURL(file);
      await player.play();
      if (attempt === request.current) setState("playing");
    } catch {
      if (attempt === request.current) setState("failed");
    }
  }

  const playing = state === "playing";
  const verb = playing ? "Pause" : state === "checking" ? "Cancel" : "Play";
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-[14px] bg-well px-3 py-2">
      <audio ref={audio} preload="none"
        onEnded={() => { setState("idle"); setPosition(0); }}
        onPause={() => setState("idle")}
        onError={() => setState("failed")}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
      />
      <button type="button" data-round-play="filled" onClick={toggle} aria-label={`${verb} original of ${title}`}
        className="grid size-11 shrink-0 place-items-center rounded-full bg-(--desk-pri) text-(--desk-on-pri)">
        {state === "checking" ? "…" : <PlayIcon playing={playing} className="size-4" />}
      </button>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-bone">Your original, while this tab is open</p>
        {duration > 0 && Number.isFinite(duration) ? (
          <div className="flex items-center gap-2">
            <input aria-label={`Seek original of ${title}`} className="h-9 min-w-0 flex-1 accent-lime" type="range" min={0}
              max={duration} step={0.1} value={position} onChange={(e) => {
                // Keep the controlled slider in sync before WebKit delivers timeupdate.
                const seconds = e.currentTarget.valueAsNumber;
                setPosition(seconds);
                audio.current!.currentTime = seconds;
              }} />
            <span className="tnum text-xs text-mute">{fmtTime(position)} / {fmtTime(duration)}</span>
          </div>
        ) : <p className="text-xs text-mute">Playing it won’t change your receipt.</p>}
      </div>
      {state === "failed" && <p role="status" className="w-full text-xs text-mute">Original unavailable. Try again.</p>}
    </div>
  );
}

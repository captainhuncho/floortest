"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { CARD, Icon } from "@/components/Kit";

export type Result = { receiver: string; artFailed: boolean; tracks: { id: string; title: string; href?: string }[] };

const LINK = "inline-flex min-h-11 w-fit items-center text-[14px] font-semibold text-bone underline underline-offset-4";

/**
 * What a send ended as, in place of the form: every track with its receipt. A held track has no receipt yet, so its
 * row says one is coming by email. The heading takes focus, so the page moves to it and a screen reader reads it.
 */
export function SendResult({ result: { receiver, artFailed, tracks }, inSent, onAnother }: { result: Result; inSent: boolean; onAnother: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, []);
  const many = tracks.length > 1;
  const arrived = tracks.filter((t) => t.href).length;
  const title =
    !arrived ? (many ? `${tracks.length} tracks are received.` : `“${tracks[0]?.title}” is received.`) : !many ? "Sent" : arrived > 1 ? `${arrived} tracks sent to ${receiver}` : `Sent to ${receiver}`;
  return (
    <section aria-labelledby="send-result" className={`${CARD} flex min-w-0 flex-col gap-3 p-4 sm:p-5`}>
      <Icon name="check" className="size-11 text-bone" />
      <h1 id="send-result" ref={heading} tabIndex={-1} className="scroll-mt-20 text-[26px] font-bold leading-tight tracking-[-0.02em] text-bone wrap-anywhere focus-visible:outline-none!">
        {title}
      </h1>
      {!many && arrived === 1 && <p className="text-[15px] text-mute wrap-anywhere">{receiver} has it. Your receipt shows when it&apos;s played, downloaded or replied to.</p>}
      <ul className="divide-y divide-line border-y border-line">
        {tracks.map((t) => (
          <li key={t.id} className="py-3">
            <p className="text-[15px] font-semibold text-bone wrap-anywhere">{t.title}</p>
            {t.href ? (
              <Link href={t.href} aria-label={many ? `Receipt for “${t.title}”` : undefined} className={LINK}>
                {many ? "Receipt" : "Open your receipt"}
              </Link>
            ) : (
              <p className="mt-1 text-[14px] text-mute">Preparing… We&apos;ll email you a receipt.</p>
            )}
          </li>
        ))}
      </ul>
      {artFailed && (
        <p className="text-[14px] text-mute">
          {arrived < tracks.length ? "Artwork can't be added while a track is preparing, so it goes without it." : <>The artwork didn&apos;t upload. {many ? "The tracks were" : "The track was"} sent without it.</>}
        </p>
      )}
      <div className="flex flex-wrap gap-x-5">
        {inSent && arrived > 0 && (
          <Link href="/dashboard/send?all=1" className={LINK}>
            Play your original in Sent
          </Link>
        )}
        <button type="button" onClick={onAnother} className={LINK}>
          Send another
        </button>
      </div>
    </section>
  );
}

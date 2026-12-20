import { ShareLink } from "./QueueCard";

const STEPS = ["Press play", "Keep, Not for me, or reply. The next track comes up automatically", "Prepare your kept tracks for a set"];

/** A desk with no tracks yet: the link in full, the Share link button and the first three steps. */
export function FirstSteps({ link }: { link: string }) {
  return (
    <section data-first-steps className="w-full p-4 text-left sm:p-6">
      <p className="text-[13px] font-semibold text-mute">No tracks yet</p>
      <h2 className="mt-1 text-[20px] font-bold leading-snug text-bone">Share your link in your next callout.</h2>
      <p className="mt-1.5 max-w-lg text-[14px] text-mute">
        Senders pick a WAV or MP3, confirm their email and send. No account needed. New tracks land here, ready to play.
      </p>
      <p className="mb-3 mt-4 text-[15px] text-bone [overflow-wrap:anywhere]">{link}</p>
      <ShareLink link={link} />
      <ol className="mt-5 divide-y divide-line border-t border-line text-[14px] text-bone">
        {STEPS.map((step, i) => (
          <li key={step} className="flex gap-3 py-3">
            <span aria-hidden className="font-semibold text-mute tnum">
              {i + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
    </section>
  );
}

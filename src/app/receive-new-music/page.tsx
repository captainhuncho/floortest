import Link from "next/link";
import { DocHead, PublicShell } from "@/components/LegalPage";
import { CARD } from "@/components/Kit";

export const metadata = {
  title: "Receive and review new music — FloorTest",
  description: "A practical way for DJs, curators and labels to collect tracks through one link, review each one and keep the music they want to play.",
  alternates: { canonical: "/receive-new-music" },
};

const steps = [
  {
    title: "Make the ask clear",
    body: "Tell artists what you want before they send. A callout can name the sound, BPM range, deadline and anything else that helps someone decide whether their track fits. A clear brief saves both sides time.",
  },
  {
    title: "Use one receiving link",
    body: "Share the same FloorTest link wherever people find you. Senders can deliver a WAV or MP3 without making an account. Their track lands at your desk with the details and message they entered.",
  },
  {
    title: "Listen and decide",
    body: "The Review Queue keeps tracks together so you can listen and choose Keep or Not for me. Those decisions are private. You can return to a track, reply to the sender or download the original when you need it.",
  },
  {
    title: "Prepare what you kept",
    body: "Kept tracks move into Prepare. Listen again, download a crate of files or export a playlist for your set. Mark Played out only when you actually played a track.",
  },
] as const;

export default function ReceiveNewMusic() {
  return (
    <PublicShell wide>
      <DocHead label="For DJs, curators and labels" title="Receive and review new music">
        <p className="max-w-[65ch] text-[13.5px] leading-6 text-mute">
          A track can arrive in a DM, an email or a transfer link, then disappear when it is time to play. A receiving link gives people one place to send and gives you one desk for the next decision.
        </p>
      </DocHead>

      <section aria-labelledby="workflow-title" className={`${CARD} p-5 sm:p-7`}>
        <h2 id="workflow-title" className="text-xl font-semibold tracking-[-0.02em]">A simple receiving workflow</h2>
        <ol className="mt-5 grid gap-5 md:grid-cols-2">
          {steps.map((step, i) => (
            <li key={step.title} className="border-t border-line pt-4">
              <p className="text-xs font-semibold text-lime">0{i + 1}</p>
              <h3 className="mt-2 text-base font-semibold">{step.title}</h3>
              <p className="mt-2 max-w-[65ch] text-[13.5px] leading-6 text-mute">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="example-title" className={`${CARD} p-5 sm:p-7`}>
        <h2 id="example-title" className="text-xl font-semibold tracking-[-0.02em]">An example: music for Friday&apos;s set</h2>
        <p className="mt-3 max-w-[70ch] text-[13.5px] leading-6 text-mute">
          Say you want Afro house between 118 and 130 BPM. Put that in a callout with a closing date, then share your receiving link in your bio or a post. An artist opens the link, sees the brief and sends a WAV or MP3 without making an account. The track arrives in your Review Queue with their details and message.
        </p>
        <p className="mt-3 max-w-[70ch] text-[13.5px] leading-6 text-mute">
          Listen when you have time. Keep the tracks you might play and mark the others Not for me; those choices stay private. Before the set, open Prepare to download the kept tracks together or export a playlist. If you play one, mark it Played out so the sender&apos;s private receipt reflects what happened.
        </p>
      </section>

      <section aria-labelledby="sender-title" className={`${CARD} p-5 sm:p-7`}>
        <h2 id="sender-title" className="text-xl font-semibold tracking-[-0.02em]">What the sender sees</h2>
        <p className="mt-3 max-w-[70ch] text-[13.5px] leading-6 text-mute">
          After sending, the artist gets a private receipt. It can show Delivered, Listened, Downloaded, Replied and Played out when those things happen. Listened requires real playback; Played out means you marked the track as played. Keep and Not for me stay on your side of the desk. The receipt never promises a reply or a play.
        </p>
        <p className="mt-3 text-[13.5px] leading-6 text-mute">
          Read more about <Link href="/after-you-send-a-track" className="text-bone underline underline-offset-4">what happens after sending a track</Link> and <Link href="/trust" className="text-bone underline underline-offset-4">file handling and private decisions</Link>.
        </p>
      </section>

      <section aria-labelledby="keep-clear-title" className={`${CARD} p-5 sm:p-7`}>
        <h2 id="keep-clear-title" className="text-xl font-semibold tracking-[-0.02em]">Keep the link useful</h2>
        <ul className="mt-3 grid gap-2 text-[13.5px] leading-6 text-mute">
          <li>Give each callout a brief that a sender can act on.</li>
          <li>Close a callout when its deadline passes, or pause your link when you cannot take more music.</li>
          <li>Use a reply when you have something useful to say; let the receipt report only what happened.</li>
          <li>Keep the tracks you may play, then prepare the files before your set.</li>
        </ul>
      </section>

      <section aria-labelledby="start-title" className={`${CARD} p-5 sm:p-7`}>
        <h2 id="start-title" className="text-xl font-semibold tracking-[-0.02em]">Start receiving</h2>
        <p className="mt-3 text-[13.5px] leading-6 text-mute">FloorTest is available by invitation during the beta. See the plans or request an invite to claim your link.</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link href="/#waitlist" className="h1e-fill inline-flex min-h-11 items-center rounded-full px-5 text-sm font-semibold">Request an invite</Link>
          <Link href="/pricing" className="inline-flex min-h-11 items-center rounded-full border border-line px-5 text-sm font-semibold text-bone hover:border-line-2">See pricing</Link>
        </div>
      </section>
    </PublicShell>
  );
}

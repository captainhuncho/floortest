import Link from "next/link";
import { DocHead, PublicShell } from "@/components/LegalPage";
import { CARD } from "@/components/Kit";
import { RETAIN_PASSED_DAYS, RETAIN_UNREVIEWED_DAYS, SIGNALS } from "@/lib/plans";

export const metadata = {
  title: "What happens after you send a track — FloorTest",
  description: "See what a FloorTest receipt tells you after you send a track to a DJ, curator or label, and what stays private.",
  alternates: { canonical: "/after-you-send-a-track" },
};

const steps = [
  { name: "Delivered", meaning: "Your track reached the receiver's desk." },
  { name: "Listened", meaning: SIGNALS.listened + "." },
  { name: "Downloaded", meaning: SIGNALS.downloaded + "." },
  { name: "Replied", meaning: SIGNALS.replied + "." },
  { name: "Played out", meaning: "The receiver marked it as played out in a set." },
] as const;

export default function AfterYouSendATrack() {
  return (
    <PublicShell>
      <DocHead label="For artists and producers" title="What happens after you send a track">
        <p className="max-w-[65ch] text-[13.5px] leading-6 text-mute">
          A FloorTest link takes your original WAV or MP3 to one receiver. You do not need an account to send. After delivery, a private receipt shows what has actually happened to your track.
        </p>
      </DocHead>

      <section aria-labelledby="receipt-title" className={`${CARD} p-5 sm:p-7`}>
        <h2 id="receipt-title" className="text-xl font-semibold tracking-[-0.02em]">What the receipt can show</h2>
        <p className="mt-3 text-[13.5px] leading-6 text-mute">The receipt starts at Delivered. Later steps appear only when they happen; none is promised.</p>
        <dl className="mt-5 divide-y divide-line border-t border-line">
          {steps.map((step) => (
            <div key={step.name} className="grid gap-1 py-4 sm:grid-cols-[120px_1fr] sm:gap-5">
              <dt className="text-[13.5px] font-semibold text-bone">{step.name}</dt>
              <dd className="max-w-[60ch] text-[13.5px] leading-6 text-mute">{step.meaning}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="private-title" className={`${CARD} p-5 sm:p-7`}>
        <h2 id="private-title" className="text-xl font-semibold tracking-[-0.02em]">What stays private</h2>
        <p className="mt-3 text-[13.5px] leading-6 text-mute">
          Keep and Not for me are the receiver’s private decisions. The receipt does not reveal them. A receiver can choose to send you a reply, but sending a track does not guarantee one or a play in a set.
        </p>
        <p className="mt-3 text-[13.5px] leading-6 text-mute">
          A track without a decision is deleted {RETAIN_UNREVIEWED_DAYS} days after delivery. One marked Not for me is deleted {RETAIN_PASSED_DAYS} days after that decision. Kept tracks remain until the receiver deletes them. The receipt does not show which retention path your track is on.
        </p>
        <p className="mt-3 text-[13.5px] leading-6 text-mute">
          Read the current <Link href="/trust" className="text-bone underline underline-offset-4">file and privacy rules</Link> before you send.
        </p>
      </section>

      <section aria-labelledby="check-title" className={`${CARD} p-5 sm:p-7`}>
        <h2 id="check-title" className="text-xl font-semibold tracking-[-0.02em]">Check your track</h2>
        <p className="mt-3 text-[13.5px] leading-6 text-mute">
          Open the private receipt you got after sending. Lost the link? We can email you a private list of the tracks you sent. If you have not sent yet, ask the DJ, curator or label for their FloorTest link: there is no public directory of receiving links.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link href="/sent" className="h1e-fill inline-flex min-h-11 items-center rounded-full px-5 text-sm font-semibold">Email me my sends</Link>
          <Link href="/receive-new-music" className="inline-flex min-h-11 items-center rounded-full border border-line px-5 text-sm font-semibold text-bone hover:border-line-2">How receiving works</Link>
        </div>
      </section>
    </PublicShell>
  );
}

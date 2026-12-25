import { botCheckKey } from "@/lib/turnstile";
import { DocHead, PublicShell } from "@/components/LegalPage";
import { CARD, Icon } from "@/components/Kit";
import { currentPerson } from "@/lib/auth";
import { ContactForm } from "./ContactForm";
import { TRACK_TOPIC } from "@/lib/contact-topics";
import { APP_URL } from "@/lib/mail";

const HOST = APP_URL.replace(/^https?:\/\//, "");

export const metadata = { title: "Contact us — FloorTest", description: "Contact FloorTest about a question, track problem, copyright claim, account appeal or safety report. A person reads every message.", alternates: { canonical: "/contact" } };

export default async function Contact({ searchParams }: { searchParams: Promise<{ report?: string; appeal?: string; takedown?: string; locked?: string; topic?: string }> }) {
  const user = await currentPerson();
  const sp = await searchParams;
  const appeal = !!sp.appeal;
  // "Report this" from the 24-hour sign-in pause (src/app/(auth)/HoldNotice.tsx): lands in the Support inbox, and we
  // reply to the email given here. Nothing about the account rides in the address.
  const locked = !!sp.locked;
  const takedown = !!sp.takedown;
  // "Ask for a copy of your data" (the Terms screen). "track" is Contact us on a receipt, whose
  // address carries nothing about the receipt. Only these two words count, never a topic from the address.
  const data = sp.topic === "data";
  const track = sp.topic === "track";
  const report = ((sp).report || "").toLowerCase().replace(/[^a-z0-9-_]/g, "").slice(0, 30);
  return (
    <PublicShell>
      <DocHead label={<><Icon name="mail" className="size-[15px]" />We reply by email</>} title="Contact us">
        <p className="text-[13.5px] leading-6 text-mute">Questions, problems with a track, or something to report. A person reads every message.</p>
      </DocHead>
      <section aria-label="Message" className={`${CARD} p-4 sm:p-6`}>
      <ContactForm
        botCheckKey={await botCheckKey()}
        name={user?.name ?? ""}
        email={user?.email ?? ""}
        topic={locked ? "Locked out of my account" : appeal ? "Suspension appeal" : takedown ? "Copyright claim" : report ? "Impersonation" : data ? "Privacy request" : track ? TRACK_TOPIC : undefined}
        message={locked ? "Password sign-in on my device is paused after wrong passwords.\nThe email of my FloorTest account: \nWas it me typing? (yes / no / not sure): " : appeal ?"Account email: \nWhy I think the suspension is a mistake: " : takedown ? "My work (title, artist):\nWhere it is on FloorTest (link, track title):\nI'm the rights holder / acting for: \nI believe in good faith this use isn't authorised, and this notice is accurate. Signed: " : report ? `I think ${HOST}/${report} is pretending to be someone else, because: ` : undefined}
      />
      </section>
    </PublicShell>
  );
}

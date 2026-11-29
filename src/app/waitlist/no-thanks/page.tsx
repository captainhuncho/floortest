import { ConfirmByPost } from "@/app/_ui/ConfirmByPost";
import { noThanks } from "./actions";

// The link carries a token that acts for the person, so it's kept out of search, out of other sites' referrer logs
// and out of caches (board #176, Safety). Pages that read searchParams render per request and aren't cached.
export const metadata = { title: "Waitlist — FloorTest", robots: { index: false, follow: false }, referrer: "no-referrer" as const };
export const dynamic = "force-dynamic";

/**
 * The "no thanks" link in a waitlist invite. Opening it shows a button; only pressing it takes the address off, so a
 * mail scanner opening the link can't.
 */
export default async function WaitlistNoThanks({ searchParams }: { searchParams: Promise<{ t?: string | string[] }> }) {
  const raw = (await searchParams).t;
  const token = (Array.isArray(raw) ? raw[0] : raw ?? "").slice(0, 200);
  const done = { title: "Taken off the waitlist", body: "This address won't get FloorTest waitlist emails, and it can't be added to the waitlist again. Nothing else changes." };
  return (
    <ConfirmByPost
      action={noThanks.bind(null, token)}
      icon="check"
      ask={{ title: "Take this address off the FloorTest waitlist?", body: "Its invite stops working and it can't be put on the waitlist again. If you have a FloorTest account, it stays as it is." }}
      button="Take me off"
      done={done}
      failed={{ title: "Too many tries", body: "Try the link again in an hour." }}
    />
  );
}

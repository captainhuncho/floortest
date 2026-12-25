import { now } from "@/lib/db";
import { trackUse } from "@/lib/usage";
import { requireRole, viewingAs } from "@/lib/auth";
import { switchOn } from "@/lib/switches";
import { redirect } from "next/navigation";
import { VerifyBanner } from "../VerifyBanner";
import { Recipients } from "./Recipients";
import { personalHistory } from "@/lib/sent-people";
import { ownSends } from "@/lib/sent";
import { RETAIN_UNREVIEWED_DAYS, unheardAfterWindow } from "@/lib/plans";
import { ago } from "@/lib/format";
import { countsLine, isListened, isWaiting, sendStep } from "@/lib/sent-groups";
import { receiptPath } from "@/lib/receipt-token";
import type { SentRow } from "../../sent/[token]/SentList";
import { PersonalSentList } from "./OriginalFiles";
import { SendComposer } from "./SendComposer";
import { SendTabs, type SentBefore } from "./SendLists";

export const metadata = { title: "Send — FloorTest" };

const BEFORE_MAX = 5;

export default async function Send({ searchParams }: { searchParams: Promise<{ to?: string; all?: string; people?: string; recipient?: string }> }) {
  const user = await requireRole("admin");
  if (!(await switchOn("send_music", user))) redirect("/dashboard/floor");
  await trackUse(user.id, "send");
  const params = await searchParams;
  const to = (params.to || "").trim().replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop()!.replace(/^@/, "").toLowerCase().replace(/[^a-z0-9-_]/g, "").slice(0, 30);
  // Only this person's own sends, on their own desk (lib/sent: scoped on the server, named columns).
  const view = await viewingAs();
  const personal = personalHistory(user, !!view);
  if (params.people === "1" && !personal) redirect("/dashboard/contacts");
  const ownDesk = !view && user.actor_id === user.id;
  const sent = await ownSends(user, !!view);
  const t = now();

  // What the browser gets for each send: the words a row prints, never the track id, token or the receiver's timestamps.
  const sends: SentRow[] = sent.map((r) => {
    const unheard = unheardAfterWindow(r, t);
    const { label, lit, at } = sendStep(r, unheard, RETAIN_UNREVIEWED_DAYS);
    return {
      href: receiptPath(r),
      title: r.title,
      receiver: r.receiver,
      label,
      lit,
      when: lit ? ago(at, t) : null,
      sentAt: r.created_at,
      listened: isListened(r),
      waiting: isWaiting(r, unheard),
    };
  });

  if (params.people === "1") {
    return <Recipients now={t} handle={params.recipient} rows={sent.map(({ id, handle, receiver, created_at }, i) =>
      ({ id, handle, receiver, created_at, receipt: sends[i] }))} />;
  }

  // Only on their own desk: on a team's desk this address is the owner's.
  const banner = !view && !user.email_verified_at && user.actor_id === user.id && <VerifyBanner email={user.email} />;

  if (params.all === "1") {
    // The full list, as the Sent history shows it (option 50): grouped by when it was sent, each row opens its receipt.
    return (
      <>
        {banner}
        <div className="page-gutter py-4 sm:py-7">
          <div className="mx-auto flex w-full max-w-2xl min-w-0 flex-col">
            <SendTabs sent />
            <h1 className="mt-1 text-[22px] font-semibold leading-tight tracking-[-0.025em] text-bone">Everything you&apos;ve sent</h1>
            {ownDesk && <p className="tnum mt-1 text-[13px] text-mute">{countsLine(sends)}</p>}
            {sends.length ? <PersonalSentList rows={sends} now={t} /> : <p className="py-8 text-center text-[13px] text-mute">{ownDesk && "Nothing sent yet. "}Each track gets a private receipt.</p>}
          </div>
        </div>
      </>
    );
  }

  // ownSends is newest first. The picker needs only the name and handle.
  const before: SentBefore[] = [];
  for (const r of sent) {
    if (!before.some((b) => b.handle === r.handle)) before.push({ handle: r.handle, name: r.receiver });
    if (before.length === BEFORE_MAX) break;
  }

  return (
    <>
      {banner}
      <div className="page-gutter py-4 sm:py-7">
        <SendComposer
          key={to}
          account={{ name: user.name, email: user.email }}
          initial={to}
          before={before}
          ownDesk={user.actor_id === user.id}
        />
      </div>
    </>
  );
}

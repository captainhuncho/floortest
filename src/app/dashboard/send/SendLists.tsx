import Link from "next/link";
import { Icon, initials } from "@/components/Kit";

export type SentBefore = { handle: string; name: string };

const segment = "inline-flex min-h-11 min-w-24 items-center justify-center rounded-[9px] text-[15px] font-semibold";
const active = segment + " bg-well text-bone";
const inactive = segment + " text-mute hover:text-bone";

export function SendTabs(props: { sent: true } | { sent: false; disabled: boolean; openSent: () => void }) {
  return (
    <nav aria-label="Music delivery" className="mx-auto mb-6 flex w-fit gap-0.5 rounded-xl border border-line p-[3px] sm:mb-10">
      {props.sent ? (
        <>
          <Link href="/dashboard/send" className={inactive}>Send</Link>
          <span aria-current="page" className={active}>Sent</span>
        </>
      ) : (
        <>
          <span aria-current="page" className={active}>Send</span>
          <button type="button" disabled={props.disabled} onClick={props.openSent} className={inactive}>Sent</button>
        </>
      )}
    </nav>
  );
}

export function SentToBefore({ people, onPick, searching, ownDesk }: {
  people: SentBefore[]; onPick: (handle: string) => void; searching: boolean; /** Sends are listed only on your own desk, so a team's desk says nothing here. */ ownDesk: boolean;
}) {
  if (!people.length) return searching || !ownDesk ? null : (
    <p className="text-sm text-mute">People you send music to will appear here.</p>
  );
  return (
    <section aria-labelledby="before-h" className="flex min-w-0 flex-col gap-2">
      <h2 id="before-h" className="font-semibold text-bone">{searching ? "Matches in Recent" : "Recent"}</h2>
      <ul className="divide-y divide-line">
        {people.map((p) => (
          <li key={p.handle}>
            <button type="button" onClick={() => onPick(p.handle)} className="flex min-h-[68px] w-full min-w-0 items-center gap-3 rounded-xl px-1 py-2 text-left hover:bg-well">
              <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-well text-sm font-semibold text-bone">
                {initials(p.name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-bone">{p.name}</span>
                <span className="block truncate text-[13px] text-mute">/{p.handle}</span>
              </span>
              <Icon name="chev" className="size-4 shrink-0 text-mute" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

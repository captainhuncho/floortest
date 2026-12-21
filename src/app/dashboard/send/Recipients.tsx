import Link from "next/link";
import { CARD, Cover, Icon, initials } from "@/components/Kit";
import { ago } from "@/lib/format";
import type { SentRow } from "../../sent/[token]/SentList";
import { recipients } from "@/lib/sent-people";
import { PersonalSentList } from "./OriginalFiles";
import { notFound } from "next/navigation";

type Entry = { id: number; handle: string; receiver: string; created_at: number; receipt: SentRow };

export function Recipients({ rows, handle, now }: { rows: Entry[]; handle?: string; now: number }) {
  const people = recipients(rows);
  const person = handle ? people.get(handle) : undefined;
  if (handle && !person) notFound();
  return (
    <div className="page-gutter py-4 sm:py-7">
      <div className="mx-auto flex max-w-2xl min-w-0 flex-col gap-4">
        <Link href={person ? "/dashboard/send?people=1" : "/dashboard/contacts"} className="inline-flex min-h-11 w-fit items-center gap-1 text-sm text-mute hover:text-bone">
          <Icon name="chev" className="size-4 rotate-180" />
          {person ? "People you’ve sent to" : "Contacts"}
        </Link>
        {person ? (
          <>
            <header className="flex flex-wrap items-center gap-3">
              <Cover text={initials(person.name)} />
              <div className="min-w-0 flex-1">
                <h1 className="text-xl font-semibold wrap-anywhere text-bone">{person.name}</h1>
                <p className="text-sm wrap-anywhere text-mute">/{person.handle}</p>
              </div>
              <Link href={`/dashboard/send?to=${encodeURIComponent(person.handle)}`} className="btn-lime min-h-11 rounded-full px-4 text-sm">Send music</Link>
            </header>
            <section aria-label="Receipts">
              <h2 className="text-sm font-semibold text-bone">Receipts</h2>
              <PersonalSentList rows={person.tracks.map((track) => track.receipt)} now={now} />
            </section>
          </>
        ) : (
          <>
            <h1 className="text-[22px] font-semibold text-bone">People you’ve sent to</h1>
            {people.size ? (
              <ul className={`${CARD} divide-y divide-line overflow-hidden`}>
                {Array.from(people.values(), (p) => (
                  <li key={p.handle}>
                    <Link href={`/dashboard/send?people=1&recipient=${encodeURIComponent(p.handle)}`} className="flex items-center gap-3 px-4 py-3 hover:bg-well">
                      <Cover text={initials(p.name)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-bone">{p.name}</span>
                        <span className="block truncate text-xs text-mute">/{p.handle} · {p.tracks.length} {p.tracks.length === 1 ? "track" : "tracks"}</span>
                      </span>
                      <span className="text-xs text-mute">{ago(p.tracks[0].created_at, now)}</span>
                      <Icon name="chev" className="size-4 shrink-0 text-mute" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-mute">When you send a track, the person you sent it to will appear here.</p>}
            <Link href="/dashboard/send" className="inline-flex min-h-11 w-fit items-center text-sm font-semibold text-lime">Send music</Link>
          </>
        )}
      </div>
    </div>
  );
}

import { EmptyState } from "@/components/Feedback";
import { trackUse } from "@/lib/usage";
import Link from "next/link";
import { contactLinks, ContactViews } from "./ContactViews";
import { personalHistory } from "@/lib/sent-people";
import { switchOn } from "@/lib/switches";
import { requireUser, viewingAs } from "@/lib/auth";
import { contactMessages, contactRows, latestTrackBySender } from "@/lib/contacts-list";
import { pickShow, pickSort, SHOWS, SORTS } from "./filters";
import { ago } from "@/lib/format";
import { Cover, Icon, SEG, segTab, initials } from "@/components/Kit";
import { ContactMenu } from "./ContactMenu";
import { SortMenu } from "./SortMenu";

export const metadata = { title: "Contacts — FloorTest" };


/** People shown at first, and how many more each "Show more" adds; the most a link can ask for. */
const PAGE = 100;
const MAX_SHOWN = 2000;

const FROMS = [
  ["all", "All"],
  ["them", "From them"],
  ["you", "Your replies"],
] as const;

const short = (ts: number, timeZone?: string) => new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone });

/** Link tabs in the kit's segmented track: the current one is marked for screen readers as the current page. */
function SegLinks({ label, value, items }: { label: string; value: string; items: { key: string; label: React.ReactNode; href: string }[] }) {
  return (
    <nav aria-label={label} className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden">
      <div className={SEG}>
        {items.map((i) => (
          <Link key={i.key} href={i.href} aria-current={i.key === value ? "page" : undefined} className={`${segTab(i.key === value)} pointer-coarse:min-h-11`}>
            {i.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

/** A person: the name and what they sent, no box and no lines. */
const LI = "-mx-2 flex min-h-[62px] items-center";

/** A filter with nobody in it (owner, 20 Dec: the app's words). */
const NOBODY: Record<string, string | undefined> = {
  verified: "Nobody with a verified email yet.",
  messages: "Nobody has sent you a message yet.",
  blocked: "You haven't blocked anyone.",
};

export default async function Contacts({ searchParams }: { searchParams: Promise<{ sort?: string; show?: string; q?: string; tab?: string; from?: string; n?: string }> }) {
  const user = await requireUser();
  await trackUse(user.id, "contacts");
  const sp = await searchParams;
  const sort = pickSort(sp.sort);
  const show = pickShow(sp.show);
  const search = (sp.q || "").trim().slice(0, 100);

  const shown = Math.min(MAX_SHOWN, Math.max(PAGE, Math.ceil((Number(sp.n) || PAGE) / PAGE) * PAGE));
  // Shared with the app's routes (src/lib/contacts-list.ts): every read runs as the signed-in person, scoped to the desk.
  const rows = await contactRows(user, { show: show[0], sort: sort[0], search, limit: shown });
  const tab = sp.tab === "messages" ? "messages" : "people";
  // The latest track from each sender on screen: shown beside the row from 768px up, where there's room.
  const latestBy = await latestTrackBySender(user, rows.map((r) => r.id));
  const from = sp.from === "them" || sp.from === "you" ? sp.from : "all";
  const messages = await contactMessages(user, from);
  const view = { ...sp, q: search, limit: shown > PAGE ? String(shown) : undefined };
  const links = contactLinks(view);
  const canSeeRecipients = personalHistory(user, !!(await viewingAs())) && await switchOn("send_music", user);
  const totals = {
    people: Number(rows[0]?.total_people ?? 0),
    sent: Number(rows[0]?.total_sent ?? 0),
    engaged: Number(rows[0]?.total_engaged ?? 0),
  };
  const tz = user.tz || undefined;

  const href = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ sort: sp.sort, show: sp.show, q: search || undefined, n: tab === "messages" ? view.limit : undefined, ...patch })) if (v) p.set(k, v);
    return `/dashboard/contacts${p.size ? `?${p}` : ""}`;
  };

  return (
    <div className="page-gutter py-4 sm:py-7">
      <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4">
        <header>
          <h1 className="text-[26px] font-bold leading-tight tracking-[-0.03em] text-bone lg:text-[34px]">Contacts</h1>
          <p className="mt-1 text-[14px] text-mute tnum">
            {totals.sent} {totals.sent === 1 ? "track" : "tracks"} from {totals.people} {totals.people === 1 ? "person" : "people"} · {totals.engaged} kept or replied
          </p>
        </header>
        <ContactViews view={view} />

        {tab === "people" ? (
          <>
            <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
              <form action="/dashboard/contacts" role="search" className="flex min-w-0 flex-1">
                {sp.show && <input type="hidden" name="show" value={sp.show} />}
                {sp.sort && <input type="hidden" name="sort" value={sp.sort} />}
                <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-well px-3 text-mute focus-within:border-mute forced-colors:focus-within:border-[Highlight]">
                  <Icon name="search" className="size-4" />
                  <span className="sr-only">Search contacts</span>
                  {/* 16px on phones so iOS doesn't zoom into the field; the desk's 15px from 640px up. */}
                  <input name="q" defaultValue={search} placeholder="Search names or emails" className="min-w-0 flex-1 bg-transparent text-base text-bone focus-visible:outline-none! placeholder:text-mute sm:text-[15px]" />
                </label>
              </form>
              {/* Four filters can outgrow a phone: the track scrolls sideways inside the gutter, never the page. */}
              <SegLinks label="Show" value={show[0]} items={SHOWS.map(([k, label]) => ({ key: k, label, href: href({ show: k === "all" ? undefined : k }) }))} />
            </div>

            {canSeeRecipients && (
              <Link href="/dashboard/send?people=1" className="flex min-h-12 items-center gap-3 rounded-[12px] bg-(--desk-sec) px-4 text-[15px] font-semibold text-bone transition-opacity hover:opacity-85">
                <Icon name="send" className="size-4 text-mute" />
                <span className="flex-1">People you’ve sent to</span>
                <Icon name="chev" className="size-4 text-mute" />
              </Link>
            )}
            <section aria-labelledby="people-h" className="flex flex-col gap-1">
              <h2 id="people-h" className="sr-only">
                People
              </h2>
              {rows.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <SortMenu options={SORTS.map(([key, label]) => ({ label, href: href({ sort: key === "recent" ? undefined : key }), on: key === sort[0] }))} />
                  {sort[0] === "recent" && <p className="text-[13px] text-mute">Newest track first</p>}
                </div>
              )}
              {rows.length === 0 ? (
                search ? (
                  <EmptyState action={{ href: "/dashboard/contacts", label: "Clear the search" }}>
                    No contacts match “{search}”. Try part of a name or an email address.
                  </EmptyState>
                ) : NOBODY[show[0]] ? (
                  <EmptyState action={{ href: href({ show: undefined }), label: "Show everyone" }}>{NOBODY[show[0]]}</EmptyState>
                ) : (
                  <EmptyState>Everyone who sends you a track shows up here, with what they sent and what you did with it.</EmptyState>
                )
              ) : (
                <ul aria-label="People" className="flex flex-col">
                  {rows.map((r) => {
                    const last = latestBy.get(r.id);
                    const kept = Number(r.kept);
                    const downloaded = Number(r.downloaded);
                    return (
                      <li key={r.id} className={LI}>
                        <Link href={links.contact(r.id)} className="flex min-w-0 flex-1 items-center gap-3 self-stretch rounded-[10px] px-2 py-2 transition-colors duration-150 hover:bg-(--desk-sec) motion-reduce:transition-none">
                          <Cover text={initials(r.name)} size="size-10" />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="flex min-w-0 items-baseline gap-2">
                              <span className="truncate text-[15px] font-semibold text-bone">{r.name}</span>
                              {r.blocked_at ? <span className="shrink-0 text-[12px] text-danger">Blocked</span> : r.verified_at ? <span className="shrink-0 text-[12px] text-mute">Verified</span> : null}
                            </span>
                            <span className="truncate text-[13px] text-mute tnum">
                              {Number(r.sent)} {Number(r.sent) === 1 ? "track" : "tracks"}
                              {r.last_at && ` · last sent ${short(r.last_at, tz)}`}
                            </span>
                          </span>
                          {last && (
                            <span className="hidden w-52 shrink-0 flex-col gap-0.5 text-right text-[13px] text-mute lg:flex">
                              <span className="truncate">{last.title}</span>
                              <span className="truncate">{last.collection ?? "Unsorted"}</span>
                            </span>
                          )}
                          {(kept > 0 || downloaded > 0) && (
                            <span className="hidden w-40 shrink-0 truncate text-right text-[13px] text-mute tnum sm:block">
                              {[kept && `${kept} kept`, downloaded && `${downloaded} downloaded`].filter(Boolean).join(" · ")}
                            </span>
                          )}
                        </Link>
                        <ContactMenu id={r.id} name={r.name} email={r.email} />
                      </li>
                    );
                  })}
                </ul>
              )}
              {totals.people > rows.length && (
                <Link
                  href={`${href({ tab: undefined, n: String(shown + PAGE) })}#people-h`}
                  className="mt-1 flex min-h-11 items-center justify-center rounded-[10px] text-[14px] font-semibold text-mute transition-colors duration-150 hover:bg-(--desk-sec) hover:text-bone motion-reduce:transition-none"
                >
                  Show more ({rows.length} of {totals.people})
                </Link>
              )}
            </section>
          </>
        ) : (
          <>
            <SegLinks label="Messages from" value={from} items={FROMS.map(([k, label]) => ({ key: k, label, href: href({ tab: "messages", from: k === "all" ? undefined : k }) }))} />
            <section aria-labelledby="messages-h" className="flex flex-col gap-1">
              <h2 id="messages-h" className="sr-only">
                Messages
              </h2>
              <p className="text-[13px] text-mute">Newest first</p>
              {messages.length === 0 ? (
                <p className="py-8 text-center text-[14px] text-mute">Messages from senders, and your replies, show up here.</p>
              ) : (
                <ul aria-label="Messages" className="flex flex-col">
                  {messages.map((m) => (
                    <li key={m.id}>
                      <Link href={links.contact(m.sender_id, m.track_id, m.id)} className="-mx-2 flex min-h-[62px] gap-3 rounded-[10px] px-2 py-3 transition-colors duration-150 hover:bg-(--desk-sec) motion-reduce:transition-none">
                        <Cover text={initials(m.name)} size="size-10" />
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className="flex items-center justify-between gap-3">
                            <span className="truncate text-[15px] font-semibold text-bone">{m.kind === "reply" ? `You → ${m.name}` : m.name}</span>
                            <span className="shrink-0 text-[12px] text-mute tnum">{ago(m.at)}</span>
                          </span>
                          <span className="line-clamp-2 text-[14px] leading-[1.45] text-bone [overflow-wrap:anywhere]">
                            {m.text}
                          </span>
                          {m.title && (
                            <span className="truncate text-[13px] text-mute">
                              About {m.title}
                              {m.collection ? ` · ${m.collection}` : ""}
                            </span>
                          )}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

import { ContactViews, contactLinks, type ContactView } from "../ContactViews";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { toPlayer } from "@/lib/player-track";
import { DetailPlayer } from "../../DetailPlayer";
import { ownedSender, ownedTrack } from "@/lib/desk";
import { contactHistory, MAX_MESSAGE_PAGE, MAX_MESSAGES, MAX_TRACKS, TRACK_PAGE, tracksShown } from "@/lib/contact";
import { mailtoHref } from "@/lib/safe-links";
import { senderEmailFor } from "@/lib/sender-email";
import { ago, fmtDate, fmtDay, fmtTime } from "@/lib/format";
import { addNote, blockSender, replyToSender } from "../../actions/review";
import { Composer, ConfirmButton } from "../../ClientBits";
import { teamDesk, theLink } from "../../linkWords";
import { CARD, Chip, Cover, Icon, SectionHead, initials } from "@/components/Kit";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const s = await ownedSender(user, Number((await params).id));
  return { title: `${s?.name ?? "Contact"} — FloorTest` };
}

/** One fact about them: what it is, then the answer at the right. */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[46px] items-center justify-between gap-4">
      <dt className="text-mute">{label}</dt>
      <dd className="text-right font-medium text-bone">{children}</dd>
    </div>
  );
}

export default async function Contact({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<ContactView & { n?: string; track?: string; page?: string; message?: string }> }) {
  const user = await requireUser();
  const s = await ownedSender(user, Number((await params).id));
  if (!s) notFound();
  const view = await searchParams;
  const links = contactLinks(view);
  const { n, track } = view;
  const shown = tracksShown(n);
  const trackId = track === undefined ? undefined : Number(track);
  if (trackId !== undefined && (!Number.isSafeInteger(trackId) || trackId <= 0 || trackId > 2147483647)) notFound();
  const page = Number(view.page ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > MAX_MESSAGE_PAGE) notFound();
  const { sent, kept, downloaded, firstSent, lastSent, tracks, thread, olderMessages } = await contactHistory(user.actor_id, user.id, s.id, shown, trackId, page);
  const contact = links.contact(s.id, undefined, undefined, n ? shown : undefined);
  if (trackId) {
    const threadUrl = links.contact(s.id, trackId, undefined, n ? shown : undefined);
    const item = tracks[0];
    if (!item) notFound();
    const source = item.deleted_at ? null : await ownedTrack(user, trackId);
    const audio = source?.sender_id === s.id ? source : null;
    return (
      <div className="page-gutter py-4 sm:py-7">
        <div className="mx-auto flex max-w-xl flex-col gap-4">
          <ContactViews view={view} />
          <Link href={contact} className="inline-flex min-h-11 items-center gap-2 text-sm text-mute hover:text-bone">
            <Icon name="chev" className="size-4 rotate-180" />{s.name}
          </Link>
          <section className={`${CARD} flex flex-col gap-4 p-4`}>
            <h1 className="text-[22px] font-semibold wrap-anywhere text-bone">{item.title}</h1>
            {audio ? (
              <DetailPlayer track={toPlayer({ ...audio, peaks: audio.peaks ? JSON.parse(audio.peaks) : null, played: !!audio.played_at, callout: item.collection_name ? { name: item.collection_name } : null })} />
            ) : <p className="text-sm text-mute">This track is no longer on your desk.</p>}
            {olderMessages && <Link className="tap-text" href={threadUrl + "&page=" + (page + 1)}>Earlier messages</Link>}
            <ol aria-label="Track conversation" className="flex flex-col gap-3">
              {!thread.length && <li className="text-sm text-mute">No messages about this track yet.</li>}
              {thread.map((line) => (
                <li key={line.id} id={`message-${line.id}`} aria-current={line.id === view.message ? "location" : undefined} className={`scroll-mt-32 aria-[current=location]:ring-1 aria-[current=location]:ring-lime/50 max-w-[88%] rounded-2xl px-4 py-3 wrap-anywhere ${line.kind === "reply" ? "self-end rounded-br-sm bg-lime/12" : "self-start rounded-bl-sm bg-well"}`}>
                  <p className="mb-1 text-xs text-mute">{line.kind === "reply" ? "You, by email" : s.name} · {fmtDate(line.at)}</p>
                  <p className="text-sm whitespace-pre-wrap text-bone">{line.text}</p>
                </li>
              ))}
            </ol>
            {page > 0 && <Link className="tap-text" href={threadUrl + "&page=" + (page - 1)}>Newer messages</Link>}
            {audio && page === 0 && <Composer key={trackId} replyOnly senderName={s.name} onNote={addNote.bind(null, s.id, trackId)} onReply={replyToSender.bind(null, s.id, trackId)} />}
          </section>
        </div>
      </div>
    );
  }
  const email = await senderEmailFor(user, s.id);
  const tz = user.tz || undefined;

  return (
    <div className="page-gutter py-4 sm:py-7">
      <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4">
        <ContactViews view={view} />
        <Link href={view.tab === "messages" ? links.messages : links.people} className="tap-text -ml-0.5 inline-flex w-fit items-center gap-1.5 text-[14px] text-mute hover:text-bone">
          <Icon name="chev" className="size-3.5 rotate-180" />
          Contacts
        </Link>

        {/* Phones: one column, the person first. From 1024px the person and the conversation on the left, their tracks on the right. */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
          <div className="flex min-w-0 flex-col gap-4">
            <section aria-labelledby="contact-h" className="flex flex-col gap-4">
              <div className="flex items-center gap-3">
                <Cover text={initials(s.name)} size="size-[52px] rounded-[14px]! text-[16px]!" />
                <div className="min-w-0 flex-1">
                  <h1 id="contact-h" className="truncate text-[22px] font-semibold leading-tight tracking-[-0.025em] text-bone">
                    {s.name}
                  </h1>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] text-mute">
                    {email && <span className="break-all">{email}</span>}
                    {s.verified_at ? (
                      <Chip tone="acc">
                        <Icon name="check" className="size-3" />
                        Verified email
                      </Chip>
                    ) : (
                      <Chip>Unverified email</Chip>
                    )}
                    {s.blocked_at && <Chip tone="down">Blocked</Chip>}
                  </p>
                </div>
              </div>
              {/* The three numbers, then the dates: one readout, no stat tiles. */}
              <dl className="grid grid-cols-3 text-center tnum">
                {(
                  [
                    ["Sent", sent],
                    ["Kept", kept],
                    ["Downloaded", downloaded],
                  ] as const
                ).map(([label, v]) => (
                  <div key={label} className="flex flex-col-reverse">
                    <dd className="mt-0.5 text-[18px] font-semibold text-bone">{v}</dd>
                    <dt className="text-[13px] text-mute">{label}</dt>
                  </div>
                ))}
              </dl>
              <dl className="rounded-[14px] border border-line bg-card px-4 text-[15px] [&>div+div]:border-t [&>div+div]:border-line">
                <Fact label="Contact since">{fmtDay(s.created_at, tz)}</Fact>
                {firstSent && sent > 1 && <Fact label="First sent">{fmtDay(firstSent, tz)}</Fact>}
                {lastSent && <Fact label="Last sent">{fmtDay(lastSent, tz)}</Fact>}
              </dl>
              <div className="grid grid-cols-2 gap-2">
                <a className="btn-ghost min-h-11 text-sm" href="#tracks-h">Tracks received</a>
                <a className="btn-ghost min-h-11 text-sm" href="#conversation-h">Messages</a>
              </div>
              {email && (
                <a href={mailtoHref(email)} className="btn-ghost min-h-11 gap-1.5 text-sm">
                  <Icon name="mail" className="size-4" />
                  Email
                </a>
              )}
            </section>

            <section aria-labelledby="conversation-h" className="flex flex-col gap-3">
              <SectionHead id="conversation-h" title="Messages" />
              {olderMessages && <p className="text-[13px] text-mute">Showing the latest {MAX_MESSAGES} messages.</p>}
              <ol className="flex flex-col gap-1.5" aria-label="Messages">
                {thread.length === 0 && <li className="text-[14px] leading-[1.5] text-mute">No messages yet. Email {s.name} below, or keep a private note only you can see.</li>}
                {thread.map((m) => (
                  <li
                    key={m.id}
                    id={`message-${m.id}`}
                    aria-current={m.id === view.message ? "location" : undefined}
                    className={`scroll-mt-32 aria-[current=location]:ring-1 aria-[current=location]:ring-lime/50 flex flex-col gap-1 rounded-[12px] border px-3 py-2.5 text-[14px] wrap-anywhere ${
                      m.kind === "message" ? "border-line bg-well" : m.kind === "reply" ? "border-transparent bg-lime/12" : "border-dashed border-line-2"
                    }`}
                  >
                    <p className="text-[12px] text-mute">
                      {m.kind === "message" ? s.name : m.kind === "reply" ? "You, by email" : "Private note"}
                      {m.track && (
                        <>
                          {" "}
                          · about{" "}
                          {m.trackId ? (
                            <Link href={links.contact(s.id, m.trackId, m.kind === "note" ? undefined : m.id, n ? shown : undefined)} className="underline underline-offset-2 hover:text-bone">
                              {m.track}
                            </Link>
                          ) : (
                            m.track
                          )}
                        </>
                      )}{" "}
                      · {fmtDate(m.at)}
                    </p>
                    {m.trackId && m.kind !== "note" ? (
                      <Link href={links.contact(s.id, m.trackId, m.id, n ? shown : undefined)} className="block text-bone hover:underline">
                        <p className="whitespace-pre-wrap leading-[1.45]">{m.text}</p>
                        <span className="mt-1 block text-xs text-lime">Open conversation →</span>
                      </Link>
                    ) : <p className="whitespace-pre-wrap leading-[1.45] text-bone">{m.text}</p>}
                  </li>
                ))}
              </ol>
              <Composer senderName={s.name} onNote={addNote.bind(null, s.id, null)} onReply={replyToSender.bind(null, s.id, null)} />
            </section>
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <section aria-labelledby="tracks-h" className="flex flex-col gap-1">
              <SectionHead id="tracks-h" title={`Tracks from ${s.name}`} />
              {tracks.length === 0 ? (
                <p className="py-3 text-[14px] leading-[1.5] text-mute">No tracks from {s.name} on this desk any more. What you said to each other stays in the conversation.</p>
              ) : (
                <ul className="flex flex-col">
                  {tracks.map((t) => {
                    const status = t.deleted_at ? null : t.decision === "kept" ? "Kept" : t.decision === "passed" ? "Not for me" : "Needs review";
                    const sub = [t.collection_name ?? "Unsorted", ago(t.created_at), t.deleted_at ? "deleted" : t.downloaded_at ? "downloaded" : t.played_at ? "listened" : null]
                      .filter(Boolean)
                      .join(" · ");
                    const inner = (
                      <>
                        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[10px] border border-line bg-well text-bone">
                          <Icon name="music" className="size-4" />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-[15px] font-semibold text-bone">{t.title}</span>
                          <span className="truncate text-[13px] text-mute">{sub}</span>
                        </span>
                        <span className="shrink-0 text-[13px] text-mute tnum">
                          <span className="sr-only">Length </span>
                          {fmtTime(t.duration)}
                        </span>
                        {status && <span className="shrink-0 text-[13px] text-mute">{status}</span>}
                      </>
                    );
                    return (
                      <li key={t.id} className={`border-t border-line first:border-t-0 ${t.deleted_at ? "opacity-60" : ""}`}>
                        {t.deleted_at ? (
                          <div className="flex min-h-11 items-center gap-2.5 py-2">{inner}</div>
                        ) : (
                          <Link
                            href={`/dashboard/review?view=queue&s=all&t=${t.id}`}
                            className="-mx-1.5 flex min-h-11 items-center gap-2.5 rounded-[10px] px-1.5 py-2 transition-colors duration-150 hover:bg-well motion-reduce:transition-none"
                          >
                            {inner}
                          </Link>
                        )}
                        <Link href={links.contact(s.id, t.id, undefined, n ? shown : undefined)} className="inline-flex min-h-11 items-center text-[13px] text-mute hover:text-bone" aria-label={`Conversation about ${t.title}`}>
                          Open conversation →
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
              {sent > tracks.length && tracks.length < MAX_TRACKS && (
                <Link
                  href={`${links.contact(s.id, undefined, undefined, shown + TRACK_PAGE)}#tracks-h`}
                  className="mt-1 flex min-h-11 items-center justify-center rounded-[10px] text-[14px] font-semibold text-mute transition-colors duration-150 hover:bg-well hover:text-bone motion-reduce:transition-none"
                >
                  Show more ({tracks.length} of {sent})
                </Link>
              )}
            </section>
            {user.role !== "member" && (
              <section aria-labelledby="intake-h" className="flex flex-col gap-2.5">
                <SectionHead id="intake-h" title="Intake" />
                <p className="text-[14px] leading-[1.5] text-mute">
                  {s.blocked_at
                    ? `Blocked on ${fmtDay(s.blocked_at)}. Uploads from ${email} are refused.`
                    : `Blocking refuses future uploads from ${email}. Existing tracks stay.`}
                </p>
                <ConfirmButton
                  action={blockSender.bind(null, s.id, !s.blocked_at)}
                  message={s.blocked_at ? `Unblock ${s.name}? They can send to ${theLink(teamDesk(user))} again.` : `Block ${s.name}? They can't send to ${theLink(teamDesk(user))} any more, and they won't be told. You can unblock them here.`}
                  confirmLabel={s.blocked_at ? "Unblock" : "Block sender"}
                  danger={!s.blocked_at}
                  className={`btn min-h-11 gap-1.5 border bg-well text-sm ${s.blocked_at ? "border-line text-bone hover:border-mute" : "border-line text-danger hover:border-danger/50 hover:bg-danger/10"}`}
                >
                  {!s.blocked_at && <Icon name="x" className="size-4" />}
                  {s.blocked_at ? "Unblock sender" : "Block sender"}
                </ConfirmButton>
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

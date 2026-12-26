import Link from "next/link";

/**
 * The shared parts of the new website design (batch 1, 19 Dec): its icons, card, rows and buttons. They take their
 * colours from .desk-look (globals.css), so they only look right inside a piece or page that carries that class.
 * Server-safe: no hooks.
 */

const PATHS = {
  floor: <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>,
  collections: <path d="M5 5v14M9 5v14M13.5 5.5l4.5 13" />,
  queue: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v8M8.5 12.5 12 16l3.5-3.5" /></>,
  prepare: <path d="M5 7l1.5 1.5L9 6M5 13l1.5 1.5L9 12M12 7h7M12 13h7M12 19h7" />,
  send: <path d="M21 3 10 14M21 3l-7 18-4-7-7-4 18-7z" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>,
  bell: <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16zM10 20.5a2 2 0 0 0 4 0" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></>,
  reply: <path d="M10 8 5 12.5l5 4.5M5 12.5h9a5 5 0 0 1 5 5V19" />,
  chev: <path d="m9 6 6 6-6 6" />,
  back: <path d="m15 6-6 6 6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  music: <><path d="M9 17V6l10-2v11" /><circle cx="6.5" cy="17" r="2.5" /><circle cx="16.5" cy="15" r="2.5" /></>,
  prev: <path d="M18 6v12l-9-6zM6 6v12" />,
  next: <path d="M6 6v12l9-6zM18 6v12" />,
  play: <path d="M8 5.5v13l11-6.5z" fill="currentColor" />,
  pause: <path d="M8.5 6v12M15.5 6v12" strokeWidth="3.4" />,
  jumpBack: <path d="M5 12a7 7 0 1 0 2.2-5.1M5 4v4h4" />,
  jumpOn: <path d="M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4" />,
  vol: <path d="M4 10v4h3l4 3.5v-11L7 10zM15 9a4 4 0 0 1 0 6" />,
  muted: <path d="M4 10v4h3l4 3.5v-11L7 10zM15 10l4 4M19 10l-4 4" />,
  share: <path d="M12 15V4M8.5 7.5 12 4l3.5 3.5M7 11H5.5v9h13v-9H17" />,
  copy: <><rect x="9" y="9" width="10" height="10" rx="2" /><path d="M15 6V5H5v10h1" /></>,
  people: <><circle cx="9" cy="8" r="3.5" /><path d="M3 20c0-4 2.5-6 6-6s6 2 6 6M15 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2 .8 3 2.7 3 5.5" /></>,
  activity: <path d="M3 12h4l2.5-6 4 12 2.5-6h5" />,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 16.5v.2" /></>,
  bars: <path d="M5 20v-7M12 20V5M19 20v-10" strokeWidth="2.4" />,
  side: <><rect x="4" y="5" width="16" height="14" rx="2" /><path d="M10 5v14" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.8v.2" /></>,
  pauseRing: <><circle cx="12" cy="12" r="9" /><path d="M10 9v6M14 9v6" /></>,
  star: <path d="m12 4 2.4 5.2 5.6.7-4.1 3.9 1 5.7-4.9-2.8-4.9 2.8 1-5.7L4 9.9l5.6-.7z" />,
  chat: <path d="M5 5h14v10h-7l-4 4v-4H5z" />,
  link: <path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1" />,
  tray: <path d="M4 13h4l1.5 3h5L16 13h4M4 13l3-8h10l3 8v6H4z" />,
  moon: <path d="M20 14A8.5 8.5 0 0 1 10 4a8.5 8.5 0 1 0 10 10z" />,
  mail: <><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="m4 7 8 6 8-6" /></>,
  shield: <path d="M12 3.5 5 6v6c0 4.5 3 7 7 8.5 4-1.5 7-4 7-8.5V6z" />,
  lock: <><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V8a4 4 0 0 1 8 0v2" /></>,
  trash: <path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13" />,
  out: <path d="M14 4H5v16h9M10 12h10M16.5 8.5 20 12l-3.5 3.5" />,
  swap: <path d="M4 8h14l-3-3M20 16H6l3 3" />,
  card: <><rect x="3.5" y="6" width="17" height="12" rx="2" /><path d="M3.5 10h17" /></>,
  keys: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h.1M11 10h.1M15 10h.1M8 14h8" /></>,
  dl: <path d="M12 4v11M8 11.5l4 4 4-4M5 20h14" />,
  note: <path d="M6 4h9l4 4v12H6zM9 12h7M9 16h7" />,
  wave: <path d="M3 12h2M7 8v8M11 5v14M15 8v8M19 10v4" />,
  list: <><path d="M4 6h10M4 11h10M4 16h6M18 6v11" /><circle cx="16.5" cy="17.5" r="2" /></>,
  sort: <path d="M8 5v14M5 8l3-3 3 3M16 19V5M13 16l3 3 3-3" />,
  more: <g fill="currentColor" stroke="none"><circle cx="6" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="18" cy="12" r="1.6" /></g>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  rename: <path d="M9 7.5H3.5v9H9M15 7.5h5.5v9H15M12 5v14M10 4.5h4M10 19.5h4" />,
  image: <><rect x="4" y="4" width="16" height="16" rx="2" /><circle cx="9" cy="9.5" r="1.6" /><path d="m5 17.5 4.5-4.5 3 3 3-3.5 4 4" /></>,
  upload: <path d="M12 15.5V4.5M8 8.5l4-4 4 4M5 20h14" />,
  folder: <path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
} as const;
export type DeskIconName = keyof typeof PATHS;

export function DeskIcon({ name, className = "size-5" }: { name: DeskIconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name]}
    </svg>
  );
}

/** The page column: 1240px at most, 16px sides on phones, 24px on tablets, 32px on laptops. */
export const DESK_COLUMN = "mx-auto w-full max-w-[1240px] px-4 tab:px-6 lg:px-8";
/** A group of rows or a panel. */
export const DESK_CARD = "overflow-hidden rounded-[14px] border border-line bg-card";
/** Small capitals over a block. */
export const DESK_EYE = "text-[11px] font-bold uppercase tracking-[0.07em] text-mute";
/** A round 44px icon button. */
export const DESK_ICON_BUTTON = "relative grid size-11 shrink-0 place-items-center rounded-full text-bone transition-colors hover:bg-ink-4 aria-expanded:bg-ink-4";

const BUTTON = "inline-flex min-h-12 items-center justify-center gap-[9px] rounded-[10px] border px-[18px] text-center text-[16px] font-semibold transition-opacity disabled:cursor-default disabled:opacity-45";
/** The main action: light on Night, black on Day. */
export const DESK_PRIMARY = `${BUTTON} border-transparent bg-(--desk-pri) text-(--desk-on-pri) hover:opacity-90`;
export const DESK_SECONDARY = `${BUTTON} border-transparent bg-(--desk-sec) text-bone hover:opacity-85`;
export const DESK_OUTLINE = `${BUTTON} border-line text-bone hover:bg-ink-4`;
/** A text action, 44px tall, underlined. */
export const DESK_LINK = "inline-flex min-h-11 items-center font-semibold text-bone underline underline-offset-4";

/** One row inside a DESK_CARD; a hairline divides it from the row above. */
export const DESK_ROW = "flex min-h-14 w-full items-center gap-3.5 border-t border-line px-4 py-2.5 text-left text-[16px] text-bone first:border-t-0";
/** Rows you can press. The focus ring sits inside the row, since the card clips what reaches past its edge. */
export const DESK_ROW_HOVER = "transition-colors hover:bg-ink-4/45 focus-visible:-outline-offset-2";

/** A row that opens a page: what leads it, the words, an optional second line, and an arrow. */
export function DeskLinkRow({ href, lead, title, detail, strong = false }: { href: string; lead?: React.ReactNode; title: React.ReactNode; detail?: React.ReactNode; strong?: boolean }) {
  return (
    <Link href={href} className={`${DESK_ROW} ${DESK_ROW_HOVER}`}>
      {lead}
      <span className="min-w-0 flex-1">
        <span className={`block break-words ${strong ? "font-semibold" : ""}`}>{title}</span>
        {detail && <span className="block text-[14px] text-mute">{detail}</span>}
      </span>
      <DeskIcon name="chev" className="size-[18px] text-faint" />
    </Link>
  );
}

/** The figure that leads a row ("9 waiting to review"). */
export function DeskCount({ n, late = false }: { n: number; late?: boolean }) {
  return (
    <span className={`grid h-[26px] min-w-[30px] shrink-0 place-items-center rounded-[13px] bg-ink-4 px-2 text-[14px] font-semibold tnum ${late ? "text-(--desk-amber)" : "text-bone"}`}>{n}</span>
  );
}

/** A line of news above a page's content: the site notice, the desk being worked on, a paused link. */
export function DeskNote({ icon, tone = "text-bone", children }: { icon: DeskIconName; tone?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-line bg-card px-4 py-3.5">
      <DeskIcon name={icon} className={`mt-0.5 size-5 ${tone}`} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A small square cover: the picture, or two letters when there is none. Decorative; the name is always beside it. */
export function DeskCover({ src, name, className = "size-[26px] rounded-md text-[9px]" }: { src: string | null; name: string; className?: string }) {
  if (src)
    // eslint-disable-next-line @next/next/no-img-element -- our own checked link, already sized by the server
    return <img src={src} alt="" loading="lazy" decoding="async" className={`shrink-0 bg-ink-4 object-cover ${className}`} />;
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center bg-card font-bold text-faint ${className}`}>
      {deskInitials(name)}
    </span>
  );
}

/** Where a list marks the track in the player: four bars that move while it plays, four still dots while it is paused. */
export function DeskBars({ playing, className = "text-lime" }: { playing: boolean; className?: string }) {
  if (playing)
    return (
      <span aria-hidden data-bars="playing" className={`hero-bars flex h-3.5 items-end gap-[2px] ${className}`}>
        <i />
        <i />
        <i />
        <i />
      </span>
    );
  return (
    <span aria-hidden data-bars="paused" className={`flex h-3.5 items-center gap-[2px] [&>i]:size-[3px] [&>i]:rounded-full [&>i]:bg-current ${className}`}>
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

/** "Harmattan Callout" to "HC": the first letters of the first two words. */
export function deskInitials(name: string) {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => [...w][0]).join("").toUpperCase() || "?";
}

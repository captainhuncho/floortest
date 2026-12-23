import Link from "next/link";
import { Icon } from "@/components/Kit";

/**
 * Collections as folders (owner, 17 Nov: "collection and projects can just be folders"). Every callout, project and
 * folder of them is one of these: a square cover in a grid at every size, its name and one line (owner, 21 Dec).
 */

/**
 * A folder's cover shows the music, never a folder icon (owner, 17 Nov: option 57 I, "four covers"). Four pieces of art
 * or more: a 2x2 square, no gaps, top left first. One to three: the first, full size (never repeated to fill four).
 * None: the plain tile with a small music note. `empty` (nothing inside and no art): a dashed square. Decoration only:
 * the row's link says what it is. `className` sets size and the outer corner; the art is clipped to it.
 */
export function FolderCover({ covers, empty = false, className, eager = false }: { covers: string[]; empty?: boolean; className: string; /** Above the fold (a folder's own page): load at once. */ eager?: boolean }) {
  const loading = eager ? "eager" : "lazy";
  if (covers.length === 0)
    return empty ? (
      <span aria-hidden className={`block shrink-0 border-[1.5px] border-dashed border-mute opacity-70 ${className}`} />
    ) : (
      <span aria-hidden className={`grid shrink-0 place-items-center border border-line bg-well text-faint ${SHADOW} ${className}`}>
        <Icon name="music" className="h-[34%] w-[34%]" />
      </span>
    );
  const shown = covers.length >= 4 ? covers.slice(0, 4) : covers.slice(0, 1);
  return (
    <span aria-hidden className={`grid shrink-0 overflow-hidden bg-well ${shown.length === 4 ? "grid-cols-2 grid-rows-2" : ""} ${SHADOW} ${className}`}>
      {shown.map((src) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={src} src={src} alt="" loading={loading} decoding="async" className="size-full min-h-0 min-w-0 object-cover" />
      ))}
    </span>
  );
}

/** The cover's one shadow: soft, no glow, no colour (option 57 I). */
const SHADOW = "shadow-[0_8px_18px_-12px_rgb(0_0_0/0.5)]";

/** The ··· on a folder or a folder page; Kit has no "more" icon, so it's drawn here. */
export function MoreDots() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-[18px]" fill="currentColor">
      <circle cx="6" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="18" cy="12" r="1.6" />
    </svg>
  );
}

/** A bare 44px round control (···, back, link), with no box of its own. */
export const ROUND = "relative z-10 grid size-11 shrink-0 place-items-center rounded-full text-mute transition-colors hover:bg-well hover:text-bone";

/** Where a callout stands, in words: Receiving (with the lime dot), Open, Full, or Closed with its date. */
export function CalloutState({ live, closed, full, closesLabel }: { live: boolean; closed: boolean; full: boolean; closesLabel: string | null }) {
  if (live)
    return (
      <span className="text-bone">
        <span aria-hidden className="mr-1 inline-block size-1.5 rounded-full bg-lime align-middle" />
        Receiving
      </span>
    );
  return <>{closed ? (full ? "Full" : `Closed${closesLabel ? ` ${closesLabel}` : ""}`) : "Open"}</>;
}

export const trackCount = (n: number) => `${n} ${n === 1 ? "track" : "tracks"}`;

/** Tiles draw art at up to about 200 px, so they ask the art routes for the small copy (?size=thumb, 192 px). */
const thumb = (url: string) => `${url}${url.includes("?") ? "&" : "?"}size=thumb`;

/**
 * One folder in the list. The whole tile opens it; `menu` is its ··· button, beside the name and above the link.
 * `spoken` is what a screen reader hears: "Open Night set, callout, 12 tracks".
 */
export function FolderRow({ href, name, spoken, covers, empty, state, line, menu, children }: { href: string; name: string; spoken: string; /** Up to four art URLs (FolderCover). */ covers: string[]; /** Nothing inside: the dashed cover. */ empty?: boolean; /** Where a callout stands, over its name. */ state?: React.ReactNode; line: React.ReactNode; menu?: React.ReactNode; /** The tile's own sheets and dialogs. */ children?: React.ReactNode }) {
  return (
    <div data-card className="relative flex flex-col gap-2">
      <FolderCover covers={covers.map(thumb)} empty={empty} className="aspect-square w-full rounded-[14px]" />
      <div className="flex min-w-0 items-start gap-0.5">
        <div className="min-w-0 flex-1">
          {state && <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] font-semibold text-mute">{state}</p>}
          <Link href={href} aria-label={spoken} className="block text-[14px] font-semibold leading-snug tracking-[-0.01em] text-bone [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-[14px] md:text-[15px]">
            {name}
          </Link>
          <p className="mt-0.5 text-[12px] leading-snug text-mute tnum md:text-[13px]">{line}</p>
        </div>
        {/* Its 44px reach past the caption, so the dots sit level with the first line. */}
        {menu && <div className="-mr-2 -mt-3">{menu}</div>}
      </div>
      {children}
    </div>
  );
}

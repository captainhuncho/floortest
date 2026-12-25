import Link from "next/link";
import { DESK_CARD, DESK_EYE, DESK_ROW, DESK_ROW_HOVER, DeskIcon, type DeskIconName } from "../../DeskLook";

/**
 * The Settings page's small parts (new design, 19 Dec): a labelled group is one card of rows, each row with an icon, a
 * title, one line under it and whatever sits on the right. Server-safe: no hooks.
 */

/** A row's box: shared by links, buttons and the rows that hold a control. */
export const ROW = DESK_ROW;
/** Rows you can press. */
export const ROW_PRESS = `${DESK_ROW} ${DESK_ROW_HOVER}`;

/** The icon, title and line under it that every row starts with. */
export function RowText({ icon, title, sub, danger = false }: { icon: DeskIconName; title: string; sub?: React.ReactNode; danger?: boolean }) {
  return (
    <>
      <DeskIcon name={icon} className={`size-5 ${danger ? "text-danger" : ""}`} />
      <span className="min-w-0 flex-1">
        <span className={`block break-words ${danger ? "text-danger" : ""}`}>{title}</span>
        {sub && <span className="block break-words text-[14px] text-mute">{sub}</span>}
      </span>
    </>
  );
}

export const Chevron = () => <DeskIcon name="chev" className="size-[18px] text-faint" />;

/** A row that opens a page. `external` pages open in a new tab and say so. */
export function Row({ href, icon, title, sub, external }: { href: string; icon: DeskIconName; title: string; sub?: React.ReactNode; external?: boolean }) {
  return (
    <Link href={href} target={external ? "_blank" : undefined} rel={external ? "noopener" : undefined} className={ROW_PRESS}>
      <RowText icon={icon} title={title} sub={sub} />
      {external && <span className="sr-only">(opens in a new tab)</span>}
      <Chevron />
    </Link>
  );
}

/** A labelled group: small capitals over one card of rows. */
export function Group({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className={`${DESK_EYE} mb-[7px] ml-1`}>
        {label}
      </h2>
      <div className={DESK_CARD}>{children}</div>
    </section>
  );
}

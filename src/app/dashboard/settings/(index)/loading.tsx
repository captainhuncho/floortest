import { SkBlock, SkeletonFrame, SkLine } from "@/components/Skeleton";
import { DESK_CARD } from "../../DeskLook";

/** One group: its small label over a card of rows, each an icon, a title and a line. */
function GroupSk({ rows }: { rows: number }) {
  return (
    <div>
      <SkLine className="mb-[7px] ml-1 w-20" />
      <div className={DESK_CARD}>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex min-h-14 items-center gap-3.5 border-t border-line px-4 py-2.5 first:border-t-0">
            <SkBlock className="size-10 shrink-0 rounded-lg" />
            <div className="flex flex-1 flex-col gap-1.5">
              <SkLine className="w-28" />
              <SkLine className="h-[11px] w-44 max-w-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Settings while it loads, in the page's own layout: the You card, then the groups in one column, or two on laptops. */
export default function Loading() {
  return (
    <SkeletonFrame className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:gap-5">
      <div className="flex flex-col gap-4">
        <SkBlock className="h-[74px] rounded-[14px]" />
        <GroupSk rows={6} />
      </div>
      <div className="flex flex-col gap-4">
        <GroupSk rows={4} />
        <GroupSk rows={4} />
        <GroupSk rows={3} />
      </div>
    </SkeletonFrame>
  );
}

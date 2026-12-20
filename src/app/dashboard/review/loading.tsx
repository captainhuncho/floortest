import { SkBlock, SkeletonFrame, SkLine } from "@/components/Skeleton";
import { DESK_CARD, DESK_COLUMN } from "../DeskLook";

/**
 * The Review Queue while it loads, in its own shape: the tabs and the table on a laptop, the card and Up next below
 * 1024px. data-queue-list keeps the top bar's search and Filters where they will be.
 */
export default function Loading() {
  return (
    <SkeletonFrame outer={`desk-look ${DESK_COLUMN} pb-10`} className="w-full">
      <div data-queue-list className="max-lg:hidden">
        <div className="mb-3 flex min-h-11 items-center gap-5 border-b border-line">
          {["w-28", "w-14", "w-24", "w-10"].map((w) => (
            <SkLine key={w} className={w} />
          ))}
        </div>
        <div className={DESK_CARD}>
          {["w-1/3", "w-2/5", "w-1/4", "w-1/3", "w-1/5", "w-2/5"].map((w, i) => (
            <div key={i} className="flex min-h-14 items-center gap-3 px-3.5">
              <SkBlock className="size-[38px] shrink-0 rounded-md" />
              <div className="flex flex-1 flex-col gap-1.5">
                <SkLine className={w} />
                <SkLine className="h-2.5 w-1/5" />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="mx-auto flex max-w-[520px] flex-col lg:hidden">
        <div className="flex min-h-11 items-center justify-between">
          <SkLine className="w-32" />
          <SkLine className="w-12" />
        </div>
        <div className={DESK_CARD}>
          <SkBlock className="aspect-[1.4] w-full rounded-none" />
          <div className="flex flex-col gap-2.5 px-4 py-4">
            <SkLine className="w-24" />
            <SkBlock className="h-7 w-3/5 rounded-lg" />
            <SkLine className="w-2/5" />
          </div>
        </div>
        {["w-1/3", "w-2/5", "w-1/4"].map((w) => (
          <div key={w} className="mt-3 flex min-h-11 items-center gap-3">
            <SkBlock className="size-[42px] shrink-0 rounded-md" />
            <div className="flex flex-1 flex-col gap-1.5">
              <SkLine className={w} />
              <SkLine className="h-2.5 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}

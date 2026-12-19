import { SkBlock, SkeletonFrame, SkLine } from "@/components/Skeleton";
import { DESK_CARD, DESK_COLUMN } from "../DeskLook";

/** The Floor while its data loads: the greeting, then two cards of four rows (one under the other below 1024px). */
export default function FloorLoading() {
  return (
    <div data-desk-page className="desk-look">
      <SkeletonFrame outer={DESK_COLUMN}>
        <SkBlock className="mb-[26px] mt-3 h-8 w-[220px] rounded-lg" />
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:gap-5">
          {[0, 1].map((card) => (
            <div key={card} className={`${DESK_CARD} flex flex-col gap-4 p-4`}>
              {[0, 1, 2, 3].map((row) => (
                <div key={row} className="flex items-center gap-3">
                  <SkBlock className="size-10 shrink-0 rounded-lg" />
                  <div className="flex flex-1 flex-col gap-2">
                    <SkLine className="w-3/5" />
                    <SkLine className="h-[11px] w-2/5" />
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </SkeletonFrame>
    </div>
  );
}

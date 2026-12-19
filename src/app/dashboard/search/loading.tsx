import { SkBlock, SkeletonFrame } from "@/components/Skeleton";
import { DESK_COLUMN } from "../DeskLook";

/** Search while it loads: the field and its two filters. */
export default function Loading() {
  return (
    <div data-desk-page className="desk-look">
      <SkeletonFrame outer={`${DESK_COLUMN} pt-[max(0.5rem,env(safe-area-inset-top))] tab:pt-3.5 lg:pt-5`} className="mx-auto max-w-[720px]">
        <SkBlock className="h-[52px] rounded-[10px]" />
        <div className="mt-3 flex gap-2">
          <SkBlock className="h-11 w-20 rounded-xl" />
          <SkBlock className="h-11 w-24 rounded-xl" />
        </div>
      </SkeletonFrame>
    </div>
  );
}

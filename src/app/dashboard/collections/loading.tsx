import { SkBlock, SkeletonFrame, SkLine } from "@/components/Skeleton";

/** Collections while they load (page.tsx): the heading, the two tabs in the middle, then a grid of covers. */
export default function Loading() {
  return (
    <SkeletonFrame outer="page-gutter py-4 sm:py-7" className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-5 sm:gap-6">
      <SkBlock className="h-[26px] w-36 rounded-[8px]" />
      <SkBlock className="mx-auto h-[54px] w-[182px] rounded-[14px] md:w-[214px]" />
      <div className="grid grid-cols-2 gap-x-3.5 gap-y-5 md:grid-cols-3 md:gap-x-[18px] md:gap-y-[22px] lg:grid-cols-4 xl:grid-cols-5">
        {["w-2/3", "w-1/2", "w-3/5", "w-2/5"].map((w) => (
          <div key={w} className="flex flex-col gap-2">
            <SkBlock className="aspect-square w-full rounded-[14px]" />
            <SkLine className={w} />
            <SkLine className="h-2.5 w-1/2" />
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}

import { SkBlock, SkeletonFrame, SkLine } from "@/components/Skeleton";

/**
 * Prepare while it loads (page.tsx): the cover with the name, the counts and Download crate beside it (under it on
 * phones), then the track rows across the page.
 */
export default function Loading() {
  return (
    <SkeletonFrame outer="page-gutter pb-20 pt-4 sm:py-7" className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-5">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:gap-[22px]">
        <SkBlock className="aspect-square w-[min(64%,240px)] shrink-0 rounded-[12px] md:w-[190px]" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <SkLine className="h-2.5 w-14" />
          <SkBlock className="h-9 w-44 rounded-[8px]" />
          <SkLine className="w-44" />
          <SkLine className="w-36" />
          <div className="mt-2 flex items-center justify-between gap-3">
            <SkBlock className="h-12 w-44 rounded-[14px]" />
            <SkBlock className="size-14 shrink-0 rounded-full" />
          </div>
        </div>
      </div>
      <div className="flex flex-col">
        {["w-1/3", "w-1/2", "w-2/5", "w-1/4", "w-1/3"].map((w, i) => (
          <div key={i} className="flex min-h-16 items-center gap-3 border-t border-line lg:min-h-14">
            <SkLine className="w-4" />
            <div className="flex flex-1 flex-col gap-1.5">
              <SkLine className={w} />
              <SkLine className="h-2.5 w-2/5" />
            </div>
            <SkBlock className="size-6 shrink-0 rounded-full" />
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}

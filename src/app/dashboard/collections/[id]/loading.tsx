import { SkBlock, SkeletonFrame, SkLine } from "@/components/Skeleton";

/**
 * A folder's page while it loads (FolderPage: a callout's and a project's alike): back and tools, the cover (centred on
 * phones, on the left from md), the name and its facts, the wide button, then numbered tracks.
 */
export default function Loading() {
  return (
    <SkeletonFrame outer="page-gutter py-3 sm:py-6" className="mx-auto flex w-full min-w-0 max-w-[1080px] flex-col gap-3 sm:gap-4 md:gap-6">
      <div className="flex items-center justify-between">
        <SkBlock className="size-9 rounded-full" />
        <SkBlock className="size-9 rounded-full" />
      </div>
      <div className="flex flex-col gap-5 md:grid md:grid-cols-[minmax(0,35fr)_minmax(0,60fr)] md:items-start md:gap-7 lg:grid-cols-[minmax(0,39fr)_minmax(0,56fr)] lg:gap-10">
        <SkBlock className="mx-auto aspect-square w-[min(288px,74vw,44dvh)] rounded-[16px] md:mx-0 md:w-full" />
        <div className="flex min-w-0 flex-col gap-4 sm:gap-5">
          <div className="flex flex-col gap-2">
            <SkBlock className="h-9 w-56 rounded-[8px]" />
            <SkLine className="w-40" />
          </div>
          <SkBlock className="h-12 rounded-[14px]" />
          <div className="flex flex-col">
            {["w-1/3", "w-1/4", "w-2/5", "w-1/5"].map((w) => (
              <div key={w} className="flex min-h-[68px] items-center gap-3">
                <SkLine className="w-5" />
                <div className="flex flex-1 flex-col gap-1.5">
                  <SkLine className={w} />
                  <SkLine className="h-2.5 w-2/5" />
                </div>
                <SkLine className="w-12" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </SkeletonFrame>
  );
}

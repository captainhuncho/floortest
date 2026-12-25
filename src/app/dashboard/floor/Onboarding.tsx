import Link from "next/link";
import type { User } from "@/lib/db";
import { gettingStarted } from "@/lib/getting-started";
import { dismissOnboarding } from "../actions/desk";
import { SkLine } from "@/components/Skeleton";
import { DESK_CARD, DESK_ROW, DESK_ROW_HOVER, DeskIcon } from "../DeskLook";


/**
 * Getting started (Desk, 13 Nov; new design, 19 Dec): five steps that tick themselves off from
 * what the account owner has done. Each open step is a row that goes where it's done; sharing happens from the link row. The page shows it only to the owner on their own desk (never in View as, never to
 * members). Gone once all five are done, once hidden, or 30 days after sign-up (src/lib/getting-started.ts).
 */
export async function Onboarding({ user }: { user: User }) {
  const steps = await gettingStarted(user.id, user.handle);
  if (!steps) return null;
  const done = steps.filter((s) => s.done).length;

  return (
    <section aria-labelledby="start-h" className={DESK_CARD}>
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 px-4 py-1">
        <h2 id="start-h" className="text-[18px] font-bold">
          Getting started
        </h2>
        <div className="flex items-center gap-1">
          <span
            role="progressbar"
            aria-label="Getting started"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={done}
            aria-valuetext={`${done} of ${steps.length} done`}
            className="text-[14px] text-mute tnum"
          >
            {done} of {steps.length} done
          </span>
          <form action={dismissOnboarding}>
            <button className="min-h-11 px-2 text-[14px] text-mute underline underline-offset-4 hover:text-bone">Hide this</button>
          </form>
        </div>
      </div>
      {/* One row per step: a ring (ticked when done), the step and one grey line, then Done or an arrow. */}
      <ol className="border-t border-line">
        {steps.map((s) => {
          const ring = (
            <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full ${s.done ? "bg-(--desk-pri) text-(--desk-on-pri)" : "border-[1.5px] border-field"}`}>
              {s.done && <DeskIcon name="check" className="size-3.5" />}
            </span>
          );
          const text = (
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className={`font-semibold ${s.done ? "text-mute" : ""}`}>
                {s.label}
                {s.done && <span className="sr-only"> (done)</span>}
              </span>
              {!s.done && <span className="text-[14px] text-mute">{s.hint}</span>}
            </span>
          );
          return (
            <li key={s.id} className="border-t border-line first:border-t-0">
              {s.done ? (
                <div className={`${DESK_ROW} border-t-0`}>
                  {ring}
                  {text}
                  <span aria-hidden className="shrink-0 text-[14px] text-mute">
                    Done
                  </span>
                </div>
              ) : (
                <Link href={s.href} className={`${DESK_ROW} border-t-0 ${DESK_ROW_HOVER}`}>
                  {ring}
                  {text}
                  <DeskIcon name="chev" className="size-[18px] text-faint" />
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The card's shape while its one query runs. */
export function OnboardingSkeleton() {
  return (
    <div aria-hidden className={`${DESK_CARD} p-4`}>
      <SkLine className="h-4 w-32" />
      <div className="mt-3 flex flex-col gap-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <SkLine key={i} className="h-4 w-3/4" />
        ))}
      </div>
    </div>
  );
}

import { switchDesk } from "./actions/account-team";
import { ROLE_LABEL } from "@/lib/account-members";
import { DESK_COLUMN, DESK_LINK, DeskIcon } from "./DeskLook";

type Desk = { id: number; name: string; role: string };

/** The desks this person can work on, each a plain form, so switching works before any script loads. */
export function DeskChoices({ current, own, teams }: { current: Desk; own: Desk; teams: Desk[] }) {
  return (
    <ul>
      {[own, ...teams].map((d) => (
        <li key={d.id}>
          <form action={switchDesk.bind(null, d.id === own.id ? null : d.id)}>
            <button
              aria-current={d.id === current.id ? "true" : undefined}
              className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-[15px] hover:bg-bone/10 ${d.id === current.id ? "font-semibold" : ""}`}
            >
              <span className="min-w-0 break-words">{d.id === own.id ? `${d.name} (yours)` : d.name}</span>
              <span className="shrink-0 text-[13px] font-normal text-mute">{ROLE_LABEL[d.role as keyof typeof ROLE_LABEL] ?? d.role}</span>
            </button>
          </form>
        </li>
      ))}
    </ul>
  );
}

/** On a teammate's desk, at the top of every page: whose desk it is and as what, and Switch desk. */
export function DeskBar({ current, own, teams }: { current: Desk; own: Desk; teams: Desk[] }) {
  return (
    <div className={`desk-look relative z-30 ${DESK_COLUMN} pb-4`}>
      <div className="flex flex-wrap items-center gap-x-3 rounded-xl border border-line bg-card px-4 py-1.5 text-[15px]">
        <DeskIcon name="people" className="size-5" />
        <span className="min-w-0 flex-1 basis-52 py-1.5">
          On <span className="font-semibold">{current.name}</span>&apos;s desk as {current.role === "admin" ? "an A&R / Admin" : "a member"}
        </span>
        <details className="relative">
          <summary className={`${DESK_LINK} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>Switch desk</summary>
          <div className="absolute right-0 z-50 mt-1 w-[min(290px,calc(100vw-4rem))] rounded-xl border border-line bg-ink-4 p-[5px] shadow-pop max-[480px]:left-0 max-[480px]:right-auto">
            <DeskChoices current={current} own={own} teams={teams} />
          </div>
        </details>
      </div>
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Dialog, DIALOG_MAIN, DIALOG_QUIET } from "@/components/Dialog";
import { DESK_CARD } from "../DeskLook";
import { DeskSwitch } from "../DeskSwitch";
import { NARROWS, narrowedBy, OPEN_FILTERS, queueHref, type Narrow, type QueueParams } from "./queueAddress";

export type FilterField = { name: Narrow; label: string; any: string; options: { value: string; label: string }[] };

/** The Queue's Filters sheet: one drop-down each, and the verified switch. Each pick changes the list behind it at once. */
export function QueueFilters({ fields, params }: { fields: FilterField[]; params: QueueParams }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  // What was picked, shown at once; the address catches up a moment later.
  const [picked, setPicked] = useState<QueueParams>({});
  const [served, setServed] = useState(params);
  if (served !== params) {
    setServed(params);
    setPicked({});
  }
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_FILTERS, show);
    return () => window.removeEventListener(OPEN_FILTERS, show);
  }, []);

  const now = { ...params, ...picked };
  const pick = (patch: QueueParams) => {
    setPicked((p) => ({ ...p, ...patch }));
    start(() => router.replace(queueHref(now, patch), { scroll: false }));
  };
  return (
    <Dialog
      open={open}
      onClose={() => setOpen(false)}
      title="Filters"
      actions={
        <>
          {narrowedBy(now) > 0 && (
            <button type="button" className={DIALOG_QUIET} onClick={() => pick(Object.fromEntries(NARROWS.map((k) => [k, ""])))}>
              Clear all
            </button>
          )}
          <button type="button" className={DIALOG_MAIN} onClick={() => setOpen(false)}>
            Done
          </button>
        </>
      }
    >
      <div aria-busy={busy} className="flex flex-col gap-4">
        {fields.map((f) => (
          <label key={f.name} className="flex flex-col gap-1.5 text-[14px] font-semibold text-bone">
            {f.label}
            <select value={now[f.name] ?? ""} onChange={(e) => pick({ [f.name]: e.target.value })} className="min-h-12 w-full rounded-[10px] border border-field bg-card px-3 text-[16px] font-normal text-bone">
              <option value="">{f.any}</option>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        ))}
        <div className={`${DESK_CARD} flex min-h-14 items-center justify-between gap-3 px-4 text-[16px]`}>
          <span aria-hidden>Verified senders only</span>
          <DeskSwitch on={now.verified === "1"} label="Verified senders only" onClick={() => pick({ verified: now.verified === "1" ? "" : "1" })} />
        </div>
      </div>
    </Dialog>
  );
}

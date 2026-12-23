"use client";

import { useTransition } from "react";
import { setTheme } from "../actions/settings";

const OPTIONS = [
  { id: "night", label: "Night" },
  { id: "day", label: "Day" },
  { id: "system", label: "System" },
] as const;

/** Night, Day, or follow the device. Applies straight away. */
export function ThemeSwitch({ current }: { current: string }) {
  const [pending, start] = useTransition();
  return (
    <div role="radiogroup" aria-label="Theme" className="flex max-w-full gap-0.5">
      {OPTIONS.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={current === o.id}
          disabled={pending}
          onClick={() => start(() => setTheme(o.id))}
          className={`min-h-11 rounded-[9px] px-[11px] text-[14px] transition-colors disabled:opacity-60 ${current === o.id ? "bg-ink-4 font-semibold text-bone" : "text-mute hover:text-bone"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

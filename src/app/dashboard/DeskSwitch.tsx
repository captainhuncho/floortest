"use client";

/** The new look's on/off switch: 52 by 32, with a press area of 44. */
export function DeskSwitch({ on, label, busy, onClick }: { on: boolean; label: string; busy?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-busy={busy}
      onClick={onClick}
      className={`relative h-8 w-[52px] shrink-0 rounded-full before:absolute before:-inset-1.5 before:content-[''] ${on ? "bg-(--color-lime)" : "bg-field"}`}
    >
      <span aria-hidden className={`switch-thumb absolute left-[3px] top-[3px] size-[26px] rounded-full ${on ? "translate-x-5 bg-(--desk-knob)" : "bg-white"}`} />
    </button>
  );
}

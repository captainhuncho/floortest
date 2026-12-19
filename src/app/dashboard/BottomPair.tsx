"use client";

import { useEffect, useState } from "react";

/** Inputs that bring up the on-screen keyboard (not ticks, sliders, buttons or file pickers). */
const TYPES_TEXT = 'textarea, [contenteditable=""], [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"], [type="submit"], [type="reset"], [type="file"], [type="color"], [type="image"], [type="hidden"])';

/** True while a text field has focus: on a phone that means the keyboard is up. */
function useTypingInField() {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const check = () => setTyping(!!document.activeElement?.matches(TYPES_TEXT));
    document.addEventListener("focusin", check);
    document.addEventListener("focusout", check);
    return () => {
      document.removeEventListener("focusin", check);
      document.removeEventListener("focusout", check);
    };
  }, []);
  return typing;
}

/**
 * Under 768px: the small player, and on phones the tabs under it, flat along the bottom edge. While a text field has
 * focus they step aside, so the keyboard never pushes them over the field. From 768px the page scrolls in its own
 * column and the player sits inside it (PlayerBar).
 */
export function BottomPair({ children }: { children: React.ReactNode }) {
  const typing = useTypingInField();
  return (
    <div data-bottom-pair data-typing={typing ? "" : undefined} className="desk-look pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col md:hidden">
      {children}
    </div>
  );
}

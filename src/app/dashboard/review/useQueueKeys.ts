"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { isTyping } from "@/components/Player";
import { isCharacterKey, overlayOpen, shortcutsOn } from "@/components/useShortcuts";

/** Number keys jump through the track: 1 = a quarter in, 4 = near the end. */
const JUMPS: Record<string, number> = { "1": 0.25, "2": 0.5, "3": 0.75, "4": 0.9 };

export type QueueKeys = {
  toggle: () => void;
  keep: () => void;
  pass: () => void;
  reply: () => void;
  undo: () => void;
  move: (by: 1 | -1) => void;
  jump: (to: number) => void;
  seekBy: (seconds: number) => void;
  /** Set in Select mode: Escape leaves it, and no other key does anything. */
  leave?: () => void;
};

/**
 * The Queue's keys: Space, K, X, R, U, J, the arrows and 1 to 4. Nothing happens while someone is typing or a menu or
 * window is open. Settings can switch the letters and numbers off; Space and the arrows stay.
 */
export function useQueueKeys(keys: QueueKeys) {
  const latest = useRef(keys);
  // Before the next key can arrive, so it acts on the track now open.
  useLayoutEffect(() => {
    latest.current = keys;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = latest.current;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || overlayOpen()) return;
      if (k.leave) return void (e.key === "Escape" && k.leave());
      // Shift+↑ and Shift+↓ are the player's volume (Player.tsx), not a move between tracks.
      if (e.shiftKey && e.key.startsWith("Arrow")) return;
      if (isCharacterKey(e) && !shortcutsOn()) return;
      const key = e.key.toLowerCase();
      if (e.code === "Space") {
        // Space on a button or link presses it.
        if (e.target instanceof HTMLElement && e.target.closest("button, a, summary, [role=slider]")) return;
        k.toggle();
      } else if (key === "k") k.keep();
      else if (key === "x") k.pass();
      else if (key === "r") k.reply();
      else if (key === "u") k.undo();
      else if (key === "j" || key === "arrowdown") k.move(1);
      else if (key === "arrowup") k.move(-1);
      else if (key === "arrowright") k.seekBy(10);
      else if (key === "arrowleft") k.seekBy(-10);
      else if (key in JUMPS) k.jump(JUMPS[key]);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

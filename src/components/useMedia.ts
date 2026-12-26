"use client";

import { useCallback, useSyncExternalStore } from "react";

/** Whether the window matches a media query, kept up to date as it is resized or turned. False on the server. */
export function useMedia(query: string) {
  const subscribe = useCallback(
    (changed: () => void) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", changed);
      return () => m.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

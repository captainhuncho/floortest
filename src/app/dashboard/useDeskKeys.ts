"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { isTyping } from "@/components/Player";
import { overlayOpen } from "@/components/useShortcuts";
import { deskKeyTarget } from "./deskKeys";

/** The desk's ⌘ keys (deskKeys.ts), listened to from every desk page. */
export function useDeskKeys(canSend: boolean) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Never while typing or with something open over the page.
      if (e.defaultPrevented || isTyping(e.target) || overlayOpen()) return;
      const to = deskKeyTarget(e, canSend);
      if (!to) return;
      e.preventDefault();
      router.push(to);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [router, canSend]);
}

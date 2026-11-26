"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** The width where the sidebar shows (Tailwind's lg). From here up the Review Queue is the List only. */
const DESKTOP = "(min-width: 1024px)";

/**
 * The Queue is parked on desktop (owner, 25 Nov): from 1024px the Review Queue always shows the List. The server can't
 * see the window's width, so the Queue's page carries this: on a wide window, and when a narrow one is widened, it goes
 * to the same view in the List (`href`), replacing the Queue's address so Back doesn't return to it.
 */
export function DesktopList({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => {
    const wide = window.matchMedia(DESKTOP);
    const go = () => {
      if (wide.matches) router.replace(href);
    };
    go();
    wide.addEventListener("change", go);
    return () => wide.removeEventListener("change", go);
  }, [router, href]);
  return null;
}

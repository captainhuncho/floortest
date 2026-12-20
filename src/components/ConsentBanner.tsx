"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef } from "react";
import { acceptedEarlierOnThisPage, clearConsent, COOKIE_SETTINGS_HASH, writeConsent } from "@/lib/consent";
import { appSheet } from "@/lib/app-sheet";
import { useConsent } from "@/lib/use-consent";

/**
 * Asks before Vercel Analytics or browser Sentry run (owner's rule, 20 Oct 2026). Accept and Not now are the same size
 * on the same small card, and both are remembered. Any link to #cookie-settings (footer, sign-in pages) brings it back.
 * The card sits bottom right (owner, 20 Dec). While it shows, `data-cookie-card` on it and its height in `--cookie-h`
 * keep the rest of the page clear of it: globals.css "The cookie card".
 * Main site only: the root layout leaves it off the ops host. Not on the pages the app opens in a sheet (app-sheet.ts).
 */
export function ConsentBanner() {
  const consent = useConsent();
  const sheet = appSheet(usePathname());
  const card = useRef<HTMLElement>(null);
  // The Cookie settings link that opened the card: focus goes to the card, then back to the link after an answer.
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const reopen = () => {
      if (window.location.hash !== COOKIE_SETTINGS_HASH) return;
      clearConsent();
      history.replaceState(null, "", window.location.pathname + window.location.search);
    };
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.<HTMLElement>(`a[href$="${COOKIE_SETTINGS_HASH}"]`);
      if (!link) return;
      event.preventDefault();
      opener.current = link;
      clearConsent();
      // Already showing: nothing appears, so move there now.
      card.current?.focus({ preventScroll: true });
    };
    reopen();
    window.addEventListener("hashchange", reopen);
    // Capture phase, so this runs before next/link and the page doesn't navigate to the hash.
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("hashchange", reopen);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  const hidden = consent !== null || sheet;
  useLayoutEffect(() => {
    const el = card.current;
    if (hidden || !el) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty("--cookie-h", `${el.offsetHeight}px`);
    measure();
    const size = new ResizeObserver(measure);
    size.observe(el);
    if (opener.current) el.focus({ preventScroll: true });
    return () => {
      size.disconnect();
      root.style.removeProperty("--cookie-h");
    };
  }, [hidden]);

  if (hidden) return null;

  const backToOpener = () => {
    opener.current?.focus({ preventScroll: true });
    opener.current = null;
  };
  const accept = () => {
    writeConsent("accepted");
    backToOpener();
  };
  const decline = () => {
    writeConsent("rejected");
    backToOpener();
    // Analytics and Sentry can't be unloaded once running; a reload stops them.
    if (acceptedEarlierOnThisPage()) window.location.reload();
  };

  const button = "tap min-h-11 rounded-[10px] bg-ink-4 px-3 text-sm font-semibold text-bone hover:bg-line-2";

  return (
    <section ref={card} tabIndex={-1} data-cookie-card aria-labelledby="consent-heading" className="cookie-card">
      <p id="consent-heading" className="text-sm leading-[1.4] text-mute">
        Can we count visits and collect crash reports so we can fix problems? Neither runs unless you say yes.{" "}
        <Link href="/cookies" className="text-bone underline underline-offset-2">
          Cookie Policy
        </Link>
      </p>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <button type="button" className={button} onClick={accept}>
          Accept
        </button>
        <button type="button" className={button} onClick={decline}>
          Not now
        </button>
      </div>
    </section>
  );
}

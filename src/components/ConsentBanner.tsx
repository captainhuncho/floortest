"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { acceptedEarlierOnThisPage, clearConsent, COOKIE_SETTINGS_HASH, writeConsent } from "@/lib/consent";
import { appSheet } from "@/lib/app-sheet";
import { useConsent } from "@/lib/use-consent";

/**
 * Asks before Vercel Analytics or browser Sentry run (owner's rule, 20 Oct 2026). Accept and Not now are the same size
 * on the same bar, and both are remembered. Any link to #cookie-settings (footer, sign-in pages) brings it back.
 * Main site only: the root layout leaves it off the ops host. Not on the pages the app opens in a sheet (app-sheet.ts).
 */
export function ConsentBanner() {
  const consent = useConsent();
  const path = usePathname();
  const sheet = appSheet(path);
  const desk = path.startsWith("/dashboard");

  useEffect(() => {
    const reopen = () => {
      if (window.location.hash !== COOKIE_SETTINGS_HASH) return;
      clearConsent();
      history.replaceState(null, "", window.location.pathname + window.location.search);
    };
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.(`a[href$="${COOKIE_SETTINGS_HASH}"]`);
      if (!link) return;
      event.preventDefault();
      clearConsent();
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

  if (consent !== null || sheet) return null;

  const decline = () => {
    writeConsent("rejected");
    // Analytics and Sentry can't be unloaded once running; a reload stops them.
    if (acceptedEarlierOnThisPage()) window.location.reload();
  };

  // On the desk it is a card in the desk's own look; everywhere else, the bar along the bottom. The buttons keep their
  // order and size in both, and Accept looks the same as Not now.
  const button = desk
    ? "tap inline-flex min-h-11 min-w-28 items-center justify-center rounded-[10px] bg-(--desk-sec) px-5 text-sm text-bone hover:opacity-85"
    : "tap inline-flex min-h-11 min-w-28 items-center justify-center rounded-full border border-line-strong px-5 text-sm text-bone hover:border-bone";

  return (
    <section
      aria-labelledby="consent-heading"
      className={
        desk
          ? "desk-look fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[60] max-w-[460px] rounded-[14px] border border-line bg-card p-4 shadow-(--desk-shadow)"
          : "fixed inset-x-0 bottom-0 z-[60] border-t border-line bg-ink-2"
      }
      style={desk ? undefined : { paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className={desk ? "flex flex-col gap-3" : "mx-auto flex max-w-5xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6"}>
        <p id="consent-heading" className={desk ? "" : "text-sm text-mute"}>
          Can we count visits and collect crash reports so we can fix problems? Neither runs unless you say yes.{" "}
          <Link href="/cookies" className="underline hover:text-bone">
            Cookie Policy
          </Link>
        </p>
        <div className="flex shrink-0 gap-2">
          <button type="button" className={button} onClick={() => writeConsent("accepted")}>
            Accept
          </button>
          <button type="button" className={button} onClick={decline}>
            Not now
          </button>
        </div>
      </div>
    </section>
  );
}

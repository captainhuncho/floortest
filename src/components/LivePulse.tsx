"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import posthog from "posthog-js";
import { pulseLoop } from "@/lib/pulse-loop";
import { onConsentChange, readConsent } from "@/lib/consent";
import { REFRESH_EVENT } from "./PullToRefresh";

/** What counts as someone using the page (src/lib/pulse-loop.ts stops checking after 5 minutes without any). */
const INPUT_EVENTS = ["pointerdown", "keydown", "wheel", "scroll", "touchstart"] as const;

/**
 * Keeps an open page current without a reload: while the tab is visible (and at once when it comes back into view), it
 * asks `url` for a small change marker and refreshes the page's data when it differs. It checks every `every` ms, slows
 * to 30 s and then 60 s while nothing changes, and stops after 5 minutes with no input until the page is used again
 * (src/lib/pulse-loop.ts), so a tab left open doesn't keep the database awake. Playback and anything typed are kept;
 * while someone is typing, the refresh waits until they leave the field.
 */
type Identity = { id: number; email: string; name: string; plan: string; role: string };

export function LivePulse({ url, every = 10_000, identity }: { url: string; every?: number; identity?: Identity }) {
  const router = useRouter();
  const last = useRef<string | null>(null);
  const due = useRef(false);

  // The dashboard is the browser boundary where a session is known. Re-identifying after a refresh restores the
  // persisted identity without adding calls to individual events or error reports.
  useEffect(() => {
    if (!identity) return;
    const identify = () =>
      posthog.identify(String(identity.id), {
        email: identity.email,
        name: identity.name,
        plan: identity.plan,
        role: identity.role,
      });
    if (readConsent() === "accepted") identify();
    return onConsentChange((consent) => {
      if (consent === "accepted") identify();
    });
  }, [identity]);

  useEffect(() => {
    let stopped = false;
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
    };
    const refresh = () => {
      if (typing()) due.current = true;
      else {
        due.current = false;
        router.refresh();
      }
    };
    /** True when the marker changed. */
    const check = async () => {
      if (stopped || document.visibilityState !== "visible") return false;
      try {
        const r = await fetch(url, { cache: "no-store" });
        if (!r.ok) return false;
        const { v } = (await r.json()) as { v: string };
        const changed = last.current !== null && v !== last.current;
        if (changed) refresh();
        last.current = v;
        return changed;
      } catch {
        // Offline for a moment: try again next time.
        return false;
      }
    };
    const loop = pulseLoop(check, every);
    const onBlur = () => due.current && setTimeout(() => !typing() && due.current && refresh(), 0);
    // A pull to refresh just reloaded the page: take the current marker without refreshing again.
    const onPulled = () => {
      last.current = null;
      loop.wake();
    };
    const onVisible = () => document.visibilityState === "visible" && loop.wake();
    const onInput = () => loop.input();
    loop.start();
    window.addEventListener(REFRESH_EVENT, onPulled);
    document.addEventListener("visibilitychange", onVisible);
    document.addEventListener("focusout", onBlur);
    for (const e of INPUT_EVENTS) window.addEventListener(e, onInput, { passive: true });
    return () => {
      stopped = true;
      loop.stop();
      document.removeEventListener("visibilitychange", onVisible);
      document.removeEventListener("focusout", onBlur);
      window.removeEventListener(REFRESH_EVENT, onPulled);
      for (const e of INPUT_EVENTS) window.removeEventListener(e, onInput);
    };
  }, [url, every, router]);

  return null;
}

"use client";

import { useEffect, useSyncExternalStore } from "react";
import { onConsentChange, readConsent } from "@/lib/consent";
import { firstTouchSource } from "@/lib/source";
import { useConsent } from "@/lib/use-consent";

/** The visit's first touch, only after Accept on the cookie banner (see src/lib/source.ts). */
function firstTouch() {
  try {
    return firstTouchSource(readConsent(), sessionStorage, {
      search: location.search,
      referrer: document.referrer,
      hostname: location.hostname,
    });
  } catch {
    return "";
  }
}

const subscribe = (onChange: () => void) => onConsentChange(onChange);

/** A hidden "source" field: empty until the visitor accepts. Call RememberSource on landing pages so the first touch survives navigation. */
export function SourceField() {
  const v = useSyncExternalStore(subscribe, firstTouch, () => "");
  return <input type="hidden" name="source" value={v} />;
}

/** Captures the first touch once the visitor accepts, on the same page load if they accept there. */
export function RememberSource() {
  const consent = useConsent();
  useEffect(() => {
    if (consent !== "pending") firstTouch();
  }, [consent]);
  return null;
}

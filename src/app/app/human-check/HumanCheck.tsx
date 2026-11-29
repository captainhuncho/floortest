"use client";

import { useEffect, useRef, useState } from "react";
import { Turnstile } from "@/components/Turnstile";

/** The app's handler (board #65 contract): it takes the plain token string and nothing else. */
type Bridge = { webkit?: { messageHandlers?: { floortestHumanCheck?: { postMessage: (token: string) => void } } } };
const handler = () => (window as unknown as Bridge).webkit?.messageHandlers?.floortestHumanCheck;
/** Longest token the app accepts. */
export const TOKEN_MAX = 2048;
const POLL_MS = 200;

type State = "checking" | "done" | "outside" | "failed";

/**
 * Runs the bot check at once and hands the solved token to the app, once. The token stays in memory: never in the
 * address, storage or the console. If the check fails it says so; "Try again" reloads the page for a fresh one.
 */
export function HumanCheck({ siteKey }: { siteKey: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>("checking");

  useEffect(() => {
    if (!siteKey) return;
    let sent = false;
    const timer = setInterval(() => {
      const app = handler();
      if (!app) {
        clearInterval(timer);
        return setState("outside");
      }
      const field = box.current?.querySelector<HTMLInputElement>('input[name="cf-turnstile-response"]');
      const token = field?.value ?? "";
      if (sent || !token || token.length > TOKEN_MAX) return;
      sent = true;
      clearInterval(timer);
      app.postMessage(token);
      setState("done");
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [siteKey]);

  if (!siteKey) return <p className="text-sm">No check is needed right now. Close this and sign in again.</p>;
  if (state === "outside") return <p className="text-sm">Open this from the FloorTest app.</p>;

  return (
    // A plain container, not a form: nothing here can be submitted, so nothing can land in the address.
    <div ref={box} className="flex flex-col items-center gap-5">
      <h1 className="text-xl">Confirm you&rsquo;re human</h1>
      <p className="text-sm" role="status">
        {state === "done" ? "Done. Signing you in…" : state === "failed" ? "The check couldn’t finish. Check your connection, then try again." : "This takes a moment. If a box appears, tap it."}
      </p>
      <Turnstile siteKey={siteKey} action="auth" theme="auto" eager onError={() => setState((s) => (s === "done" ? s : "failed"))} />
      {state !== "done" && (
        <button type="button" onClick={() => window.location.reload()} className="min-h-11 rounded-full border px-5 text-sm">
          Try again
        </button>
      )}
    </div>
  );
}

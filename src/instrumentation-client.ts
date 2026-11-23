import * as Sentry from "@sentry/nextjs";
import posthog from "posthog-js";
import { sentryOptions } from "./lib/sentry-options";
import { onConsentChange, onOpsSite, readConsent } from "./lib/consent";

const posthogToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const posthogHost = process.env.NEXT_PUBLIC_POSTHOG_HOST;

if (!posthogToken) {
  if (process.env.NODE_ENV !== "production") {
    throw new Error("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured");
  }
} else if (!posthogHost) {
  if (process.env.NODE_ENV !== "production") {
    throw new Error("NEXT_PUBLIC_POSTHOG_HOST variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_HOST is configured");
  }
}

// Browser crashes (a page breaking on someone's phone) reach Sentry; the server can't see those.
// Reports go through our own address (/api/monitoring) so privacy blockers, such as Safari's advanced
// protection, don't flag the page for contacting a third party.
// Tracing headers go only to our own API, never to an audio request: those redirect to the storage bucket, which
// refuses unknown headers (CORS), so the waveform drawn on first play would never load.
// Browser reports start only after the visitor accepts on the cookie banner (owner's rule, 20 Oct 2026): at load when
// they already have, or the moment they do. Server-side reports (no IP, no personal data) are unaffected.
// Never on the ops host, which has no banner (owner, 4 Nov 2026), even if an earlier visit there said yes.
const notAudio = "(?!api/tracks/\\d+/audio)";
let started = false;
let posthogStarted = false;

function startPostHog() {
  if (!posthogToken || !posthogHost || posthogStarted) return;
  posthogStarted = true;
  posthog.init(posthogToken, {
    api_host: posthogHost,
    defaults: "2025-05-24",
    capture_exceptions: true,
    tracing_headers: [window.location.hostname],
    debug: process.env.NODE_ENV === "development",
  });
}

function startSentry() {
  if (started) return;
  started = true;
  Sentry.init({
    ...sentryOptions,
    tunnel: "/api/monitoring",
    tracePropagationTargets: [new RegExp(`^/(?!/)${notAudio}`), new RegExp(`^${window.location.origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/${notAudio}`)],
  });
}
if (!onOpsSite()) {
  if (readConsent() === "accepted") {
    startPostHog();
    startSentry();
  } else {
    onConsentChange((consent) => {
      if (consent === "accepted") {
        startPostHog();
        startSentry();
      }
    });
  }
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;

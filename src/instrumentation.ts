import * as Sentry from "@sentry/nextjs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";

import { redactUrl } from "./lib/redact-url";

const posthogToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const posthogHost = process.env.NEXT_PUBLIC_POSTHOG_HOST;

/** This provider exports only log records emitted through posthogLog below. */
export const posthogLogProvider = posthogToken && posthogHost
  ? new LoggerProvider({
      resource: resourceFromAttributes({ "service.name": "floortest" }),
      processors: [
        new BatchLogRecordProcessor({
          exporter: new OTLPLogExporter({
            url: `${posthogHost.replace(/\/$/, "")}/i/v1/logs`,
            headers: {
              Authorization: `Bearer ${posthogToken}`,
              "Content-Type": "application/json",
            },
          }),
        }),
      ],
    })
  : undefined;

export const posthogLog = posthogLogProvider?.getLogger("floortest.posthog");

export async function register() {
  const { sentryOptions } = await import("./lib/sentry-options");
  Sentry.init(sentryOptions);
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (!posthogLogProvider && process.env.NODE_ENV !== "production") {
      const variable = posthogToken ? "NEXT_PUBLIC_POSTHOG_HOST" : "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN";
      console.warn(`${variable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${variable} is configured`);
    }
    if (posthogLogProvider) {
      const shutdownLogs = () => void posthogLogProvider.shutdown().catch(() => {});
      process.once("SIGTERM", shutdownLogs);
      process.once("SIGINT", shutdownLogs);
    }
    const { getPostHogServer } = await import("./lib/posthog-server");
    getPostHogServer();
  }
}

/** Every unhandled server error goes to Sentry (stack traces, grouping) and the admin incident feed. */
export async function onRequestError(err: unknown, request: Parameters<typeof Sentry.captureRequestError>[1], context: Parameters<typeof Sentry.captureRequestError>[2]) {
  const e = err as Error & { digest?: string };
  // A visitor navigating away mid-load isn't a problem worth reporting.
  if (/stream closed early|aborted|ECONNRESET|socket hang up/i.test(e?.message ?? "")) return;
  Sentry.captureRequestError(err, request, context);
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ getPostHogServer }, { recordIncident }] = await Promise.all([import("./lib/posthog-server"), import("./lib/incidents")]);
  const posthog = getPostHogServer();
  if (posthog) {
    posthog.captureException(e);
    await posthog.flush().catch(() => {});
  }
  await recordIncident("server_error", e?.message || "Server error", `${e?.digest ? `digest ${e.digest}\n` : ""}${e?.stack ?? ""}`, `${request.method} ${redactUrl(request.path)}`);
}

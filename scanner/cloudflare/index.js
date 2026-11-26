import { Container, getContainer } from "@cloudflare/containers";
import { refusal } from "./routes.js";

/**
 * FloorTest's virus scanner on Cloudflare Containers. The container is ../Dockerfile unchanged (ClamAV + server.mjs);
 * this Worker lets only a few routes through. Settings are Worker secrets (SCAN_SECRET, S3_ENDPOINT, S3_BUCKET,
 * SCAN_ACCESS_KEY_ID, SCAN_SECRET_ACCESS_KEY) handed to the container at start.
 *
 * The container sleeps after 10 minutes without a request (owner, 26 Oct: running all the time cost about $6.50 a
 * month in memory alone). Memory and disk are billed only while it runs. Waking takes about 15–30 seconds: the app holds
 * uploads finished while it sleeps and wakes it once per batch (/wake, within a daily budget: src/lib/scan-budget.ts),
 * and its check waits through a wake-up (src/lib/scan.ts).
 *
 *   GET  /status  the container's state, without waking it (uptime monitor, the app's health report)
 *   GET  /health  ClamAV answers; wakes the container and waits for it (the daily uptime check); needs the secret
 *   POST /wake    starts the container and returns at once; needs the secret, so nobody else can keep it running
 *   POST /scan    waits for the container to be ready (up to 90 s), then scans; needs the secret
 *
 * Which routes need the secret: ./routes.js.
 */
export class Scanner extends Container {
  defaultPort = 8080;
  sleepAfter = "10m";
  /** Set once a polite stop was sent for this run; cleared when the container starts again. */
  stopSent = false;

  onStart() {
    this.stopSent = false;
  }

  /**
   * After 10 idle minutes: a polite stop (SIGTERM, which server.mjs handles). If it is still running at the next check,
   * 10 minutes later, it is forced off (SIGKILL), so a process that ignores SIGTERM can never keep it billed all day
   * (17 Nov: it ran about 94% of the time because the stop signal was ignored). No scan is running at either point:
   * the library only calls this with no request in flight.
   */
  async onActivityExpired() {
    if (!this.container.running) return;
    if (this.stopSent) {
      console.log("Still running 10 minutes after the stop signal: forcing it off");
      await this.destroy();
      return;
    }
    this.stopSent = true;
    await this.stop();
  }

  /**
   * The Worker's 15-minute cron asks this (board #132): a backup to the alarm behind `sleepAfter`, in case that alarm is
   * ever lost. Same rule as the library's own check: nothing to do while asleep or while a request is in flight; idle
   * for 10+ minutes gets the same polite-then-forced stop. Asking doesn't count as activity, so it never keeps it awake.
   */
  async idleCheck() {
    if (!this.container.running) return "asleep";
    if (!this.isActivityExpired()) return "busy";
    await this.onActivityExpired();
    this.renewActivityTimeout();
    return "stopped";
  }

  constructor(ctx, env) {
    super(ctx, env);
    const { SCAN_SECRET, S3_ENDPOINT, S3_BUCKET, SCAN_ACCESS_KEY_ID, SCAN_SECRET_ACCESS_KEY } = env;
    this.envVars = { SCAN_SECRET, S3_ENDPOINT, S3_BUCKET, SCAN_ACCESS_KEY_ID, SCAN_SECRET_ACCESS_KEY, PORT: "8080" };
  }
}

const scanner = (env) => getContainer(env.SCANNER);

/** Port 8080 opens only once ClamAV has loaded its signatures (../start.sh), so "port ready" means "can scan". */
const READY = { cancellationOptions: { portReadyTimeoutMS: 90_000 } };

const starting = () => Response.json({ error: "Scanner starting" }, { status: 503, headers: { "Retry-After": "10" } });

const worker = {
  /** Every 15 minutes (wrangler.jsonc): stop the container if it has been idle 10+ minutes. Never starts it. */
  async scheduled(_event, env) {
    const result = await scanner(env).idleCheck().catch((e) => `failed: ${e?.message ?? e}`);
    if (result !== "asleep") console.log(`idle check: ${result}`);
  },

  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const route = `${request.method} ${pathname}`;
    if (route === "GET /status") {
      // Reads the container's stored state only: no request reaches the container, so it stays asleep.
      const state = await scanner(env).getState().catch(() => null);
      return Response.json({ worker: true, container: state?.status ?? "unknown" });
    }
    const refused = await refusal(route, request, env);
    if (refused) return refused;
    if (route === "POST /wake") {
      ctx.waitUntil(scanner(env).startAndWaitForPorts(READY).catch(() => {}));
      return Response.json({ waking: true }, { status: 202 });
    }
    try {
      await scanner(env).startAndWaitForPorts(READY);
      return await scanner(env).fetch(request);
    } catch {
      // Still starting after 90 s, or restarting: the app treats this as "waking", waits and asks again.
      return starting();
    }
  },
};

export default worker;

import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { pulseLoop } from "../src/lib/pulse-loop";

// 26 Nov loop hunt: an open page (LivePulse) must make at most one check, and so at most one refresh, per pulse, even
// when the tab is hidden and shown again or a check fails. Fake timers: no real waiting.
const flush = () => new Promise((done) => setImmediate(done));
async function advance(ms: number, step = 500) {
  for (let t = 0; t < ms; t += step) {
    mock.timers.tick(step);
    await flush();
  }
}

/** A loop whose checks report a change every time, as a page refreshing on each pulse would. */
function page(base: number, opts: { fail?: () => boolean; slow?: number } = {}) {
  const at: number[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const loop = pulseLoop(async () => {
    at.push(Date.now());
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      if (opts.slow) await new Promise((done) => setTimeout(done, opts.slow));
      if (opts.fail?.()) throw new Error("offline");
      return true;
    } finally {
      inFlight--;
    }
  }, base);
  return { at, loop, maxInFlight: () => maxInFlight };
}

test("one check per pulse while the page is open", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  try {
    const p = page(8_000);
    p.loop.start();
    await flush();
    await advance(40_000);
    assert.deepEqual(p.at, [0, 8_000, 16_000, 24_000, 32_000, 40_000]);
    p.loop.stop();
  } finally {
    mock.timers.reset();
  }
});

test("hidden then shown: one check at once, and the next pulse a full period later, not two", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  try {
    const p = page(8_000);
    p.loop.start();
    await flush();
    await advance(3_000);
    // The tab comes back into view (LivePulse's visibilitychange handler) twice in quick succession.
    p.loop.wake();
    p.loop.wake();
    await flush();
    await advance(8_000);
    assert.deepEqual(p.at, [0, 3_000, 11_000]);
    p.loop.stop();
  } finally {
    mock.timers.reset();
  }
});

test("a wake during a slow check doesn't start a second one alongside it", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  try {
    const p = page(8_000, { slow: 2_000 });
    p.loop.start();
    await flush();
    await advance(1_000);
    p.loop.wake();
    await advance(20_000);
    assert.equal(p.maxInFlight(), 1);
    // First check 0–2 s; the next one a full period after it ends (10 s), then every 10 s.
    assert.deepEqual(p.at, [0, 10_000, 20_000]);
    p.loop.stop();
  } finally {
    mock.timers.reset();
  }
});

test("failed checks wait for the next pulse instead of retrying at once", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  try {
    const p = page(8_000, { fail: () => true });
    p.loop.start();
    await flush();
    await advance(24_000);
    // Three failures at base pace, then the loop slows to 30 s (next check at 46 s): never a burst.
    assert.deepEqual(p.at, [0, 8_000, 16_000]);
    p.loop.stop();
  } finally {
    mock.timers.reset();
  }
});

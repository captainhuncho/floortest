import assert from "node:assert/strict";
import { test } from "node:test";
import { SWIPE_LINE, SWIPE_TILT, swipeIntent, swipeOutcome, swipeProgress, swipeTilt } from "../src/lib/card-swipe";

test("a press that moves up or down first stays a page scroll, never a drag", () => {
  assert.equal(swipeIntent(4, 30), "scroll");
  assert.equal(swipeIntent(-10, -40), "scroll");
  // Mostly sideways with a little drift is a drag.
  assert.equal(swipeIntent(30, 14), "drag");
  assert.equal(swipeIntent(-30, 5), "drag");
});

test("small movement is still a tap: it neither drags nor scrolls", () => {
  assert.equal(swipeIntent(0, 0), "wait");
  assert.equal(swipeIntent(12, 12), "wait");
  assert.equal(swipeIntent(-8, 3), "wait");
});

test("letting go past the line decides: right keeps, left is not for me", () => {
  assert.equal(swipeOutcome(SWIPE_LINE, 900), "kept");
  assert.equal(swipeOutcome(-SWIPE_LINE, 900), "passed");
  assert.equal(swipeOutcome(240, 2000), "kept");
});

test("letting go early springs back and decides nothing", () => {
  assert.equal(swipeOutcome(SWIPE_LINE - 1, 900), null);
  assert.equal(swipeOutcome(-60, 900), null);
  assert.equal(swipeOutcome(0, 0), null);
});

test("a quick flick decides before the line, a slow short drag does not", () => {
  assert.equal(swipeOutcome(50, 60), "kept");
  assert.equal(swipeOutcome(-50, 60), "passed");
  assert.equal(swipeOutcome(50, 400), null);
  // Too short to be meant, however fast.
  assert.equal(swipeOutcome(20, 5), null);
});

test("the stamp fades in up to the line and the tilt stops at its limit", () => {
  assert.equal(swipeProgress(0), 0);
  assert.equal(swipeProgress(SWIPE_LINE / 2), 0.5);
  assert.equal(swipeProgress(-SWIPE_LINE * 3), 1);
  assert.equal(swipeTilt(1000), SWIPE_TILT);
  assert.equal(swipeTilt(-1000), -SWIPE_TILT);
  assert.equal(swipeTilt(0), 0);
});

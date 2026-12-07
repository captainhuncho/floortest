import assert from "node:assert/strict";
import { test } from "node:test";
import { firstTouchSource, SOURCE_KEY, sourceFromLanding, type SourceStore } from "../src/lib/source";

function memoryStore(initial: Record<string, string> = {}): SourceStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const landing = { search: "?utm_source=insta&utm_medium=bio&utm_campaign=launch", referrer: "", hostname: "floortest.app" };

test("nothing is stored before the visitor makes a choice", () => {
  const store = memoryStore();
  assert.equal(firstTouchSource(null, store, landing), "");
  assert.equal(store.data.size, 0);
});

test("nothing is stored after Not now, and an earlier value is removed", () => {
  const store = memoryStore({ [SOURCE_KEY]: "insta / bio / launch" });
  assert.equal(firstTouchSource("rejected", store, landing), "");
  assert.equal(store.data.has(SOURCE_KEY), false);
});

test("after Accept the first touch on this page is stored and kept", () => {
  const store = memoryStore();
  assert.equal(firstTouchSource("accepted", store, landing), "insta / bio / launch");
  assert.equal(store.data.get(SOURCE_KEY), "insta / bio / launch");
  // A later page without tags keeps the first touch.
  assert.equal(firstTouchSource("accepted", store, { ...landing, search: "" }), "insta / bio / launch");
});

test("a blocked store never throws and stores nothing", () => {
  const blocked: SourceStore = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(firstTouchSource("accepted", blocked, landing), "");
  assert.equal(firstTouchSource(null, blocked, landing), "");
});

test("reads paid clicks, utm tags and other referring sites as before", () => {
  assert.equal(sourceFromLanding({ search: "?gclid=x&utm_source=a", referrer: "", hostname: "floortest.app" }), "paid: click-id");
  assert.equal(sourceFromLanding({ search: "", referrer: "https://news.example/a", hostname: "floortest.app" }), "ref: news.example");
  assert.equal(sourceFromLanding({ search: "", referrer: "https://floortest.app/x", hostname: "floortest.app" }), "");
  assert.equal(sourceFromLanding({ search: "", referrer: "not a url", hostname: "floortest.app" }), "");
});

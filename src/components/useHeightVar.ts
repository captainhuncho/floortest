"use client";

import { useCallback } from "react";

/** A ref that keeps an element's height in a CSS variable on `<html>` while it is on the page, for pieces that have to stand clear of it. */
export function useHeightVar(name: `--${string}`) {
  return useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      const root = document.documentElement;
      const measure = () => root.style.setProperty(name, `${el.offsetHeight}px`);
      measure();
      const size = new ResizeObserver(measure);
      size.observe(el);
      return () => {
        size.disconnect();
        root.style.removeProperty(name);
      };
    },
    [name],
  );
}

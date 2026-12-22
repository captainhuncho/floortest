import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const parts = new URL("./stubs/browser-parts.js", import.meta.url).href;

/**
 * For tests that open a page on the server. Files marked "use client" need the browser's React build, which tests don't
 * load, and the page only passes them props, so empty parts stand in. Call it before importing the page.
 */
export function stubBrowserParts() {
  registerHooks({
    resolve(specifier, context, next) {
      const found = next(specifier, context);
      if (!found.url.startsWith("file:") || !found.url.includes("/src/")) return found;
      const source = readFileSync(fileURLToPath(found.url.split("?")[0]), "utf8");
      return /^\s*["']use client["']/.test(source) ? { url: parts, shortCircuit: true } : found;
    },
  });
}

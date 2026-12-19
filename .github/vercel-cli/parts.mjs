/** The decoded form, or the text as it is when it isn't valid encoding. */
export const decoded = (v) => {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};

/** The parts of an address an error message could quote: its password (as written and decoded), user and host. */
export function partsOf(value) {
  try {
    const u = new URL(value);
    return [u.password, decoded(u.password), u.username, u.host, u.hostname];
  } catch {
    return []; // Not a URL.
  }
}

/** A pulled setting's value: its quotes and escapes undone. */
export function unquoted(raw) {
  const value = raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
  return value.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}

/** What to mask: each line of each value, but not short ones like "1", which would only blank out ordinary log text. */
export const maskable = (values) => [...new Set(values.flatMap((v) => v.split("\n")).map((v) => v.trim()).filter((v) => v.length >= 6))];

/**
 * GitHub reads these lines and never shows them. It decodes "%" in a command, so a "%" is sent encoded. Anywhere else
 * (the manual fallback on the Mac) they would only put the values on the screen, so nothing is printed.
 */
export const mask = (values) => {
  if (process.env.GITHUB_ACTIONS !== "true") return;
  for (const v of maskable(values)) process.stdout.write(`::add-mask::${v.replaceAll("%", "%25")}\n`);
};

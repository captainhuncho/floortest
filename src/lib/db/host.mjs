/**
 * Which database an address means. Shared by the deploy check (.github/vercel-cli/database-address.mjs, run by Node as it
 * is, so this file imports nothing) and the database marker (marker.ts): both must read the same host from an address.
 * Plain JavaScript, so Node runs it without a build; its types are in host.d.mts.
 */
export const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** Neon's pooled and direct addresses for one database differ only by "-pooler": the same host here. */
export const sameHostForm = (host) => host.trim().toLowerCase().replace("-pooler.", ".");

/**
 * The one host an address names, or "". A comma, a "#" or a second "@" is refused: the database driver can read a
 * different host from those than the URL parser does.
 */
function oneHost(value) {
  if (/[\s,#]/.test(value) || value.split("@").length !== 2) return "";
  try {
    const u = new URL(value);
    return /^postgres(ql)?:$/.test(u.protocol) ? sameHostForm(u.hostname) : "";
  } catch {
    return "";
  }
}

/** The host of an online postgres address, or "" if it isn't exactly one. */
export function postgresHost(value) {
  const host = oneHost(value);
  return HOST.test(host) ? host : "";
}

/** Whether an address means a database on this computer. One that can't be read as a single host counts as online. */
export const isLocalAddress = (value) => ["localhost", "127.0.0.1", "[::1]"].includes(oneHost(value));

/**
 * Which database an address means. Shared by the deploy check (.github/vercel-cli/database-address.mjs, run by Node as it
 * is, so this file imports nothing) and the database marker (marker.ts): both must read the same host from an address.
 * Plain JavaScript, so Node runs it without a build; its types are in host.d.mts.
 */
export const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** Neon's pooled and direct addresses for one database differ only by "-pooler": the same host here. */
export const sameHostForm = (host) => host.trim().toLowerCase().replace("-pooler.", ".");

/**
 * The host of a postgres address, or "" if it isn't exactly one. A comma, a "#" or a second "@" is refused: the
 * database driver can read a different host from those than the URL parser does.
 */
export function postgresHost(value) {
  if (/[\s,#]/.test(value) || value.split("@").length !== 2) return "";
  try {
    const u = new URL(value);
    const host = sameHostForm(u.hostname);
    return /^postgres(ql)?:$/.test(u.protocol) && HOST.test(host) ? host : "";
  } catch {
    return "";
  }
}

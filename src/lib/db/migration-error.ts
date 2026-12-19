/**
 * What may be said about a failed migration. Deploys run on GitHub and their log is public, while a database error's
 * message and detail can quote a row: only names this codebase chose and the error's code are kept, never its text.
 */
export function migrationError(e: unknown, migration: string | null): string {
  const of = (e !== null && typeof e === "object" ? e : {}) as Record<string, unknown>;
  // Postgres puts the names in *_name with postgres.js and in plain fields with PGlite.
  const name = (...keys: string[]) => keys.map((k) => of[k]).find((v) => typeof v === "string" && /^[A-Za-z0-9_]{1,63}$/.test(v));
  const parts = { migration, code: name("code"), table: name("table_name", "table"), constraint: name("constraint_name", "constraint") };
  const known = Object.entries(parts).flatMap(([k, v]) => (v ? [`${k} ${v}`] : []));
  return `Migrations failed: ${known.join(", ") || "no code given"}.`;
}

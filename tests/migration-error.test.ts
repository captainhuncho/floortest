// A failed migration in the public deploy log (scripts/migrate.ts): its id, the error's code and the table or
// constraint. Never the message or detail, which can quote a person's row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { Db } from "../src/lib/db/client";
import { migrate } from "../src/lib/db/client";
import { migrationError } from "../src/lib/db/migration-error";
import { MIGRATIONS } from "../src/lib/db/migrations";

const EMAIL = "someone@example.test";
const row = { message: `duplicate key (${EMAIL})`, detail: `Key (email)=(${EMAIL}) already exists.`, query: `update users set email = '${EMAIL}'`, parameters: [EMAIL], code: "23505" };

test("only the code, the migration id and the names are kept, from either driver", () => {
  const said = "Migrations failed: migration 0001_init, code 23505, table users, constraint users_email_key.";
  assert.equal(migrationError(Object.assign(new Error(row.message), row, { table_name: "users", constraint_name: "users_email_key" }), "0001_init"), said);
  assert.equal(migrationError({ ...row, table: "users", constraint: "users_email_key" }, "0001_init"), said);
  // A name that isn't a plain identifier isn't trusted to be one.
  assert.equal(migrationError({ ...row, code: EMAIL, table: EMAIL, constraint: `x ${EMAIL}` }, null), "Migrations failed: no code given.");
  for (const odd of [new Error(EMAIL), EMAIL, null, undefined]) assert.equal(migrationError(odd, null), "Migrations failed: no code given.");
});

test("the migration that failed is the one named", async () => {
  const failing = MIGRATIONS[1].id;
  let at: string | null = null;
  const db = {
    kind: "pglite",
    run: async (sql: string, ...args: unknown[]) => {
      if (sql.startsWith("insert into public.schema_migrations") && args[0] === failing) throw Object.assign(new Error(row.message), row);
    },
    all: async () => [],
    tx: async (fn: (q: unknown) => Promise<unknown>) => fn(db),
  } as unknown as Db;
  await assert.rejects(migrate(db, (id) => { at = id; }));
  assert.equal(at, failing);
});

test("the script itself prints one safe line when it can't reach the database", () => {
  const r = spawnSync("npx", ["tsx", "scripts/migrate.ts"], { encoding: "utf8", env: { ...process.env, DATABASE_URL: "postgres://someone%40example.test:p4ssw0rd@127.0.0.1:1/app" } });
  assert.equal(r.status, 1);
  const out = r.stdout + r.stderr;
  assert.match(out, /^Migrations failed: code ECONNREFUSED\.$/m);
  assert.doesNotMatch(out, /someone|p4ssw0rd|127\.0\.0\.1/);
});

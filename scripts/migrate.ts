// Applies pending database migrations. Run on deploy: `npm run db:migrate` (uses DATABASE_URL).
import { getDb, migrate } from "../src/lib/db/client";
import { expectedMarker, MarkerStop } from "../src/lib/db/marker";
import { migrationError } from "../src/lib/db/migration-error";

process.env.DB_AUTO_MIGRATE = "false";
let migration: string | null = null;
(async () => {
  const db = await getDb();
  await migrate(
    db,
    (id) => {
      migration = id;
    },
    expectedMarker(process.env),
  );
  migration = null;
  const rows = await db.all<{ id: string }>("select id from schema_migrations order by id");
  console.log(`Database (${db.kind}) is at: ${rows.map((r) => r.id).join(", ")}`);
  await db.close();
})().catch((e) => {
  // Never the error itself: the deploy log is public and the error can quote a person's row.
  console.error(e instanceof MarkerStop ? `${e.message} See docs/operations.md (Database markers).` : migrationError(e, migration));
  process.exit(1);
});

// The live or test marker in each online database (src/lib/db/marker.ts): a deploy stops before it changes anything in
// a database that isn't marked for it, the app never goes down because of it, and a practice restore keeps working.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testDataDir } from "./test-db";
import { migrate, openPglite, type Db } from "../src/lib/db/client";
import { isLocalAddress, postgresHost, sameHostForm } from "../src/lib/db/host.mjs";
import { APP_SKIPPED, checkMarker, expectedMarker, fingerprint, MarkerStop, NOT_MARKED, type Asker } from "../src/lib/db/marker";
import { MIGRATIONS } from "../src/lib/db/migrations";

process.env.DATA_DIR = testDataDir("ft-marker-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
process.env.CRON_SECRET = "cron-test-secret";
delete process.env.DATABASE_URL;

const LIVE = "ep-made-up-live-1.example.test";
const TEST = "ep-made-up-test-1.example.test";
const mark = (word: string, host: string) => `floortest ${word} ${fingerprint(host)}`;

/** What happens: "stops", "runs" (waiting migrations may run), "skips" (they don't, and nothing stops). */
function outcome(asker: Asker, comment: string | null, host: string, waiting: boolean) {
  try {
    return checkMarker(asker, comment, host, waiting).run ? "runs" : "skips";
  } catch (e) {
    assert.ok(e instanceof MarkerStop);
    assert.doesNotMatch(e.message, /ep-|example|[0-9a-f]{16}/, "no host or fingerprint in what is said");
    return "stops";
  }
}

test("who may migrate what: every asker against every marker, with and without a migration waiting", () => {
  const markers = { right: mark("live", LIVE), otherWord: mark("test", LIVE), copied: mark("live", TEST), swapped: mark("test", TEST), missing: null, postgresOwn: "standard public schema", broken: "floortest live abc" };
  //                            [waiting, nothing waiting]
  const table: Record<string, Record<keyof typeof markers, [string, string]>> = {
    live: { right: ["runs", "runs"], otherWord: ["stops", "stops"], copied: ["stops", "stops"], swapped: ["stops", "stops"], missing: ["stops", "runs"], postgresOwn: ["stops", "runs"], broken: ["stops", "runs"] },
    test: { right: ["stops", "stops"], otherWord: ["runs", "runs"], copied: ["stops", "stops"], swapped: ["stops", "stops"], missing: ["stops", "runs"], postgresOwn: ["stops", "runs"], broken: ["stops", "runs"] },
    unsaid: { right: ["stops", "runs"], otherWord: ["stops", "runs"], copied: ["stops", "runs"], swapped: ["stops", "runs"], missing: ["stops", "runs"], postgresOwn: ["stops", "runs"], broken: ["stops", "runs"] },
    app: { right: ["skips", "runs"], otherWord: ["skips", "runs"], copied: ["skips", "runs"], swapped: ["skips", "runs"], missing: ["skips", "runs"], postgresOwn: ["skips", "runs"], broken: ["skips", "runs"] },
    copy: { right: ["stops", "stops"], otherWord: ["stops", "stops"], copied: ["runs", "runs"], swapped: ["runs", "runs"], missing: ["runs", "runs"], postgresOwn: ["runs", "runs"], broken: ["runs", "runs"] },
  };
  for (const [asker, rows] of Object.entries(table))
    for (const [name, [waiting, idle]] of Object.entries(rows)) {
      const comment = markers[name as keyof typeof markers];
      assert.equal(outcome(asker as Asker, comment, LIVE, true), waiting, `${asker}, ${name}, waiting`);
      assert.equal(outcome(asker as Asker, comment, LIVE, false), idle, `${asker}, ${name}, nothing waiting`);
    }
  // An address that couldn't be read as one host never matches, whatever the marker holds.
  for (const asker of ["live", "copy"] as const) assert.equal(outcome(asker, mark("live", ""), "", true), "stops", asker);
  assert.equal(checkMarker("live", null, LIVE, false).say, NOT_MARKED);
});

test("only live and test can be said by a setting, and anything odd counts as nobody said", () => {
  assert.equal(expectedMarker({ DATABASE_EXPECTED: "live" }), "live");
  assert.equal(expectedMarker({ DATABASE_EXPECTED: "test", VERCEL_ENV: "production" }), "test", "the deploy's own word wins");
  assert.equal(expectedMarker({ VERCEL_ENV: "production" }), "live");
  assert.equal(expectedMarker({ VERCEL_ENV: "preview" }), "test");
  for (const odd of ["", "copy", "app", "LIVE", " live", "live ", "production", "unsaid", "constructor"]) {
    assert.equal(expectedMarker({ DATABASE_EXPECTED: odd, VERCEL_ENV: "production" }), "unsaid", `DATABASE_EXPECTED "${odd}"`);
    if (odd !== "production") assert.equal(expectedMarker({ VERCEL_ENV: odd }), "unsaid", `VERCEL_ENV "${odd}"`);
  }
  assert.equal(expectedMarker({}), "unsaid");
  // "copy" is written in one place only: the practice restore.
  const users = ["scripts", "src/app", "src/lib", ".github"].flatMap((d) => fs.readdirSync(d, { recursive: true, encoding: "utf8" }).map((f) => path.join(d, f))).filter((f) => /\.(ts|tsx|mjs|yml)$/.test(f) && /migrate\([^)]*"copy"/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(users, [path.join("src/lib", "restore-drill.ts")]);
});

test("the pooled and the direct address are the same database, and an address with two hosts is none", () => {
  const at = (host: string) => postgresHost(`postgresql://owner:pw@${host}/app?sslmode=require`);
  assert.equal(at("ep-made-up-1-pooler.db.example.test"), at("EP-made-up-1.db.example.test"));
  for (const odd of ["a.example.test,b.example.test", "a.example.test#", "x@b.example.test", "", "a b.example.test"]) assert.equal(at(odd), "", odd);
  assert.match(fs.readFileSync(".github/vercel-cli/database-address.mjs", "utf8"), /import \{[^}]*postgresHost[^}]*\} from "\.\.\/\.\.\/src\/lib\/db\/host\.mjs"/, "the deploy check reads hosts with the same function");
});

test("an online address gives its connection that host, and one on this computer none", async () => {
  const { openPostgres } = await import("../src/lib/db/client");
  const hostOf = async (url: string) => {
    const db = await openPostgres(url); // Connects only at its first query.
    await db.close();
    return db.host;
  };
  assert.equal(await hostOf("postgresql://o:p@ep-made-up-1-pooler.db.example.test/app"), "ep-made-up-1.db.example.test");
  // Marked online, so its marker is checked, though no host can be read from it.
  assert.equal(await hostOf("postgresql://o:p@ep-made-up-1.db.example.test/app?x=@localhost/"), "");
  assert.equal(await hostOf("postgresql://o:p@127.0.0.1:1/app"), undefined);
  assert.equal(await hostOf("postgresql://o:p@localhost:1/app"), undefined);
});

test("only an address whose one host is this computer counts as local", () => {
  const at = (rest: string) => `postgresql://o:p@${rest}`;
  for (const local of ["localhost/app", "localhost:5432/app", "127.0.0.1:1/app", "[::1]:5432/app", "localhost"]) assert.equal(isLocalAddress(at(local)), true, local);
  const online = "ep-made-up-1.db.example.test";
  for (const other of [`${online}/app?x=@localhost/`, `${online}/app?options=x%40localhost/`, `${online}/@localhost/app`, `${online}/app#@localhost/`, `localhost,${online}/app`, `x,${online}@localhost/app`, `localhost.example.test/app`, `${online}/app`, ""]) assert.equal(isLocalAddress(at(other)), false, other);
  for (const unreadable of ["", "localhost", "not an address", "https://o:x@localhost/app"]) assert.equal(isLocalAddress(unreadable), false, unreadable);
});

/** An empty database that counts as online, at `host`. */
async function online(host: string): Promise<Db> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-marker-db-"));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { ...(await openPglite(dir)), host };
}
const tables = async (db: Db) => Number((await db.all<{ n: number }>("SELECT COUNT(*)::int AS n FROM pg_tables WHERE schemaname = 'public'"))[0].n);

/** Runs `work` and returns what it printed. */
async function printed(work: () => Promise<unknown>) {
  const { log } = console;
  const said: string[] = [];
  console.log = (...a: unknown[]) => void said.push(a.join(" "));
  try {
    await work();
  } finally {
    console.log = log;
  }
  return said;
}

test("a stopped deploy writes nothing, not even its own table; the app carries on; the right marker lets it through", async () => {
  const db = await online(LIVE);
  try {
    await assert.rejects(migrate(db, undefined, "live"), MarkerStop);
    await db.run(`comment on schema public is '${mark("test", TEST)}'`);
    await assert.rejects(migrate(db, undefined, "live"), MarkerStop);
    await assert.rejects(migrate(db, undefined, "test"), MarkerStop, "a copy of the test database isn't the test database");
    await assert.rejects(migrate(db, undefined, "unsaid"), MarkerStop);
    assert.deepEqual(await printed(() => migrate(db)), [APP_SKIPPED]);
    assert.equal(await tables(db), 0, "nothing was created");

    await db.run(`comment on schema public is '${mark("live", LIVE)}'`);
    assert.deepEqual(await printed(() => migrate(db, undefined, "live")), ["Database marker checked."]);
    const done = await db.all("select id from schema_migrations");
    assert.equal(done.length, MIGRATIONS.length);
    assert.deepEqual(await printed(() => migrate(db)), [], "the app with nothing waiting says nothing");
    // A changed address or a wrong marker: the next deploy stops, the app doesn't.
    const moved = { ...db, host: TEST };
    await assert.rejects(migrate(moved, undefined, "live"), MarkerStop);
    await migrate(moved);
  } finally {
    await db.close();
  }
});

test("the owner's two blocks in the docs save markers the deploy accepts, and refuse anything but one host name", async () => {
  const section = fs.readFileSync("docs/operations.md", "utf8").split("### Database markers")[1].split("\n## ")[0];
  const blocks = [...section.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1].replace(/^ {3}/gm, ""));
  assert.equal(blocks.length, 2);
  const [live, forTest] = blocks;
  assert.equal(live.replace("floortest live", "floortest test"), forTest, "the same but for the one word");
  const db = await online("");
  const comment = async () => (await db.all<{ c: string | null }>("select obj_description('public'::regnamespace) as c"))[0].c;
  const good = "ep-made-up-1-pooler.nowhere.aws.neon.tech";
  const address = new URL("postgresql://host/app");
  address.hostname = good;
  try {
    for (const [word, block] of [["live", live], ["test", forTest]] as const) {
      assert.equal(block.split("HOST").length, 2, "one place to fill in");
      const before = await comment();
      for (const bad of ["HOST", "", good.replace("neon.tech", "example.test"), address.href, `${good}/app`, `${good},${good}`, `${good} ${good}`, "neon.tech", `${good}.example.test`])
        await assert.rejects(db.run(block.replace("HOST", () => bad)), /not one database host name/, `${word}: ${bad}`);
      assert.equal(await comment(), before, "nothing was saved");
      for (const paste of [good, ` ${good}\n`, good.replace("-pooler", "").toUpperCase(), `\t${good}\r\n`]) {
        await db.run(block.replace("HOST", () => paste));
        assert.equal(checkMarker(word, await comment(), sameHostForm(good), true).run, true, `${word}: ${JSON.stringify(paste)}`);
      }
    }
  } finally {
    await db.close();
  }
});

test("a practice restore goes into a database with no marker, and never into one marked for its own address", async () => {
  const { restoreInto } = await import("../src/lib/restore-drill");
  const db = await online(LIVE);
  try {
    await db.run(`comment on schema public is '${mark("live", LIVE)}'`);
    await assert.rejects(restoreInto(db, { created_at: "x", tables: {} }), MarkerStop);
    assert.equal(await tables(db), 0);
    await db.run("comment on schema public is null");
    await restoreInto(db, { created_at: "x", tables: {} });
    assert.ok((await tables(db)) > 50);
  } finally {
    await db.close();
  }
});

test("a deploy that skipped its migrations: one incident however often it's noticed, and only the detailed health check says so", async () => {
  const { q } = await import("../src/lib/db");
  const { missingUpdates, reportMissingUpdates } = await import("../src/lib/db/missing");
  const { GET } = await import("../src/app/api/health/route");
  const health = async (auth?: string) => {
    const r = await GET(new Request("http://localhost/api/health", { headers: { "x-real-ip": "5.5.5.5", ...(auth ? { authorization: auth } : {}) } }));
    return { status: r.status, body: (await r.json()) as { ok: boolean; problems?: string[] } };
  };
  const open = await health();
  assert.deepEqual(await missingUpdates(), []);
  await reportMissingUpdates();
  const incidents = () => q.count("SELECT COUNT(*) AS n FROM incidents WHERE message LIKE 'The database is missing%'");
  assert.equal(await incidents(), 0);

  // During a deploy the old version meets a database that is ahead of it: nothing it needs is missing.
  await q.run("INSERT INTO schema_migrations (id, applied_at) VALUES ('9999_from_a_newer_version', 1)");
  await reportMissingUpdates();
  assert.equal(await incidents(), 0);
  await q.run("DELETE FROM schema_migrations WHERE id = '9999_from_a_newer_version'");

  const [before, last] = MIGRATIONS.slice(-2).map((m) => m.id);
  const rows = await q.all<{ id: string; applied_at: number }>("SELECT id, applied_at FROM schema_migrations WHERE id IN (?, ?)", before, last);
  await q.run("DELETE FROM schema_migrations WHERE id = ?", last);
  try {
    const said = "The database is missing 1 update that this version needs.";
    assert.deepEqual(await missingUpdates(), [said]);
    await Promise.all(Array.from({ length: 5 }, () => reportMissingUpdates()));
    assert.equal(await incidents(), 1);
    assert.equal((await q.get<{ detail: string }>("SELECT detail FROM incidents WHERE message = ?", said))?.detail, "Run a deploy to add it. Steps: docs/operations.md, Database markers.");
    assert.ok((await health("Bearer cron-test-secret")).body.problems?.includes(said));
    assert.deepEqual(await health(), open, "the public answer is the same");

    await q.run("DELETE FROM schema_migrations WHERE id = ?", before);
    await q.run("UPDATE app_state SET updated_at = 0 WHERE key = 'once:migrations_missing'"); // The next day.
    await reportMissingUpdates();
    assert.equal((await q.get<{ detail: string }>("SELECT detail FROM incidents WHERE message = 'The database is missing 2 updates that this version needs.'"))?.detail, "Run a deploy to add them. Steps: docs/operations.md, Database markers.");
  } finally {
    for (const r of rows) await q.run("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?) ON CONFLICT DO NOTHING", r.id, Number(r.applied_at));
  }
});

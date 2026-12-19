// The build's database address (.github/vercel-cli/database-address.mjs): the secret wins over anything pulled, a wrong
// or swapped one stops the run before a migration, and neither the log nor the finished build ever holds it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SCRIPT = path.resolve(".github/vercel-cli/database-address.mjs");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-deploy-address-"));
const LIVE = "postgresql://owner:p%40ss-live@ep-live-1-pooler.db.example.test/app?sslmode=require";
const PREVIEW = "postgresql://owner:p%40ss-preview@ep-preview-1-pooler.db.example.test/app?sslmode=require";
const LIVE_HOST = "ep-live-1-pooler.db.example.test";
const PULLED = 'VERCEL_ENV="x"\nAPP_URL="https://app.example.test"\nNEXT_PUBLIC_SENTRY_DSN="https://key@sentry.example.test/1"\n';

function run(args: string[], env: Record<string, string>) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } as never });
  const lines = (r.stdout + r.stderr).split("\n").filter(Boolean);
  // What GitHub shows: everything but the mask commands.
  return { code: r.status, masks: lines.filter((l) => l.startsWith("::add-mask::")).map((l) => l.slice(12)), log: lines.filter((l) => !l.startsWith("::add-mask::")).join("\n") };
}

function check(target: string, address: string | undefined, pulled = PULLED, host: string | undefined = LIVE_HOST) {
  const file = path.join(dir, "pulled-settings");
  fs.writeFileSync(file, pulled);
  const r = run(["check", target, file], { ...(address === undefined ? {} : { DATABASE_URL: address }), ...(host === undefined ? {} : { PRODUCTION_DATABASE_HOST: host }) });
  for (const secret of ["p%40ss", "p@ss", "ep-live", "ep-preview", "owner:"]) assert.ok(!r.log.includes(secret), `the log shows ${secret}`);
  return { ...r, file: fs.readFileSync(file, "utf8") };
}

test("each environment's own address passes, pooled or direct, and its parts are masked", () => {
  for (const [target, address] of [["production", LIVE], ["production", LIVE.replace("-pooler", "")], ["preview", PREVIEW]] as const) {
    const r = check(target, address);
    assert.equal(r.code, 0, r.log);
    // A "%" is sent encoded, as GitHub decodes it.
    const u = new URL(address);
    for (const part of [address, u.password, "p@ss-" + (target === "preview" ? "preview" : "live"), u.hostname]) assert.ok(r.masks.includes(part.replaceAll("%", "%25")), part);
  }
});

test("an empty or different pulled address is taken out, and the rest stays as it was", () => {
  for (const line of ['DATABASE_URL=""', "DATABASE_URL=", 'DATABASE_URL="postgres://other.example.test/x"', 'export DATABASE_URL="postgres://other.example.test/x"']) {
    const r = check("preview", PREVIEW, `${line}\n${PULLED}`);
    assert.equal(r.code, 0, r.log);
    assert.equal(r.file, PULLED);
  }
  assert.match(check("preview", PREVIEW, `DATABASE_URL_OTHER="kept"\n${PULLED}`).file, /DATABASE_URL_OTHER="kept"/);
});

test("a missing, malformed or swapped address stops the run", () => {
  for (const bad of [undefined, ""]) assert.match(check("production", bad).log, /missing/);
  for (const bad of ["https://ep-live-1.db.example.test/app", "ep-live-1.db.example.test", `${LIVE}\n`, `"${LIVE}"`, "postgres://localhost/x", "postgres://"]) {
    const r = check("production", bad);
    assert.equal(r.code, 1);
    assert.match(r.log, /isn't one postgres address/);
  }
  for (const swapped of [check("production", PREVIEW), check("preview", LIVE), check("preview", LIVE.replace("-pooler", ""))]) {
    assert.equal(swapped.code, 1);
    assert.match(swapped.log, /not the production database|is the production database/);
  }
  for (const host of [undefined, "", LIVE]) {
    const r = check("preview", PREVIEW, PULLED, host);
    assert.equal(r.code, 1);
    assert.match(r.log, /PRODUCTION_DATABASE_HOST/);
  }
  assert.equal(check("staging", PREVIEW).code, 1);
});

test("a setting the build reads that wasn't pulled is named, and stops the run", () => {
  const r = check("production", LIVE, 'APP_URL=""\nOTHER="x"\n');
  assert.equal(r.code, 1);
  assert.match(r.log, /APP_URL, NEXT_PUBLIC_SENTRY_DSN/);
});

test("a finished build that holds any part of the address is refused, and a clean one passes", () => {
  const built = path.join(dir, "output");
  fs.mkdirSync(path.join(built, "functions/a.func"), { recursive: true });
  const file = path.join(built, "functions/a.func/index.js");
  const scan = () => run(["built", built], { DATABASE_URL: LIVE });
  fs.writeFileSync(file, "process.env.DATABASE_URL");
  assert.equal(scan().code, 0);
  for (const part of [LIVE, "p%40ss-live", "p@ss-live", "ep-live-1-pooler.db.example.test", "ep-live-1.db.example.test"]) {
    fs.writeFileSync(file, `const x = "${part}";`);
    const r = scan();
    assert.equal(r.code, 1, part);
    assert.ok(!r.log.includes("live-1") && !r.log.includes("ss-live"), "says where, not what");
  }
  assert.equal(run(["built", fs.mkdtempSync(path.join(dir, "empty-"))], { DATABASE_URL: LIVE }).code, 1, "nothing to check is not a pass");
});

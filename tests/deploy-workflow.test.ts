// The deploy path (board #574): GitHub builds, Vercel only hosts. These rules keep the deploy token out of reach of
// forks and logs, and keep Vercel from building (and migrating) a second time.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const workflow = fs.readFileSync(".github/workflows/deploy.yml", "utf8");
const lines = workflow.split("\n").filter((l) => !/^\s*#/.test(l));
const code = lines.join("\n");

test("Vercel builds nothing from Git: the workflow is the only deploy path", () => {
  const vercel = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
  assert.equal(vercel.git?.deploymentEnabled, false);
  assert.equal(vercel.buildCommand, "npm run vercel-build", "the build that runs the migrations");
});

test("deploys run only on pushes to main and mobile-next, never for pull requests", () => {
  assert.match(code, /^on:\n {2}push:\n {4}branches: \[main, mobile-next\]\n(?! )/m);
  assert.doesNotMatch(code, /pull_request|workflow_run|issue_comment|repository_dispatch/);
});

test("least privilege, environments for the token, and a newer push cancels an older run", () => {
  assert.match(code, /^permissions: \{\}$/m);
  const grants = lines.filter((l) => /^\s+\w[\w-]*: (read|write)$/.test(l)).map((l) => l.trim());
  assert.ok(grants.length > 0);
  for (const g of grants) assert.equal(g, "contents: read");
  assert.match(code, /environment: \$\{\{ github\.ref_name == 'main' && 'production' \|\| 'preview' \}\}/);
  assert.match(code, /concurrency:\n {2}group: deploy-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: true/);
});

test("actions are pinned to commit SHAs and the Vercel CLI to an exact version", () => {
  const uses = lines.filter((l) => /\buses:/.test(l));
  assert.ok(uses.length > 0);
  for (const u of uses) assert.match(u, /@[0-9a-f]{40}\b|uses: \.\/\.github\/workflows\/ci\.yml$/, u);
  assert.match(code, /VERCEL_CLI: vercel@\d+\.\d+\.\d+$/m);
});

test("the pulled environment never leaves the runner or reaches the log", () => {
  assert.doesNotMatch(code, /upload-artifact|actions\/cache|set -x|set -o xtrace|cat \.vercel|\.vercel\/\.env[^"]*"?\s*>>|printenv|env\s*$/m);
  assert.match(code, /persist-credentials: false/);
  assert.match(code, /pull --yes [^\n]*> \/dev\/null$/m, "vercel pull prints nothing");
  // Step outputs reach shell commands only through env, never pasted into the script.
  for (const l of lines.filter((x) => /^\s+run:/.test(x))) assert.doesNotMatch(l, /\$\{\{/, l);
});

test("a deploy waits for the checks on the same commit, and the checks get no secrets", () => {
  assert.match(code, /^ {2}checks:\n(?: {4}.*\n)*? {4}uses: \.\/\.github\/workflows\/ci\.yml$/m);
  assert.match(code, /^ {2}deploy:\n {4}needs: checks$/m);
  assert.doesNotMatch(code, /secrets: inherit/);
  const ci = fs.readFileSync(".github/workflows/ci.yml", "utf8");
  assert.match(ci, /^ {2}workflow_call: \{\}$/m);
});

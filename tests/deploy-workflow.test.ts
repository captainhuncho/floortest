// The deploy path (board #574): GitHub builds, Vercel only hosts. These rules keep the deploy token out of reach of
// forks, install scripts, the build and the log, and keep Vercel from building (and migrating) a second time.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const workflow = fs.readFileSync(".github/workflows/deploy.yml", "utf8");
const lines = workflow.split("\n").filter((l) => !/^\s*#/.test(l));
const code = lines.join("\n");

type Step = { name: string; text: string; env: string; run: string };

/** The deploy job's steps, each with its own env block and its run script (single- or multi-line). */
function steps(): Step[] {
  const job = code.slice(code.indexOf("\n  deploy:\n"));
  const at = job.indexOf("\n    steps:\n");
  return job
    .slice(at + "\n    steps:\n".length)
    .split(/\n(?= {6}- )/)
    .map((text) => {
      const name = /name: (.+)/.exec(text)?.[1] ?? text.split("\n")[0].trim();
      const env = /\n {8}env:\n((?: {10}.*\n?)*)/.exec(text)?.[1] ?? "";
      const run = /\n {8}run: (\|\n((?: {10}.*\n?)*)|.*)/.exec(text);
      return { name, text, env, run: run ? (run[2] ?? run[1]) : "" };
    });
}

const SECRET = /secrets\.VERCEL_(TOKEN|ORG_ID|PROJECT_ID)/;
const TALKS_TO_VERCEL = ["Pull settings and environment", "Upload the finished build", "Point the test link at this build"];

test("Vercel builds nothing from Git: the workflow is the only deploy path", () => {
  const vercel = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
  assert.equal(vercel.git?.deploymentEnabled, false);
  assert.equal(vercel.buildCommand, "npm run vercel-build", "the build that runs the migrations");
  assert.equal(vercel.installCommand, "npm ci --ignore-scripts", "no install script runs with the pulled values");
});

test("deploys run only on pushes to main and mobile-next, never for pull requests", () => {
  assert.match(code, /^on:\n {2}push:\n {4}branches: \[main, mobile-next\]\n(?! )/m);
  assert.doesNotMatch(code, /pull_request|workflow_run|issue_comment|repository_dispatch/);
});

test("least privilege, environments for the token, and only mobile-next runs are cancelled by a newer push", () => {
  assert.match(code, /^permissions: \{\}$/m);
  const grants = lines.filter((l) => /^\s+\w[\w-]*: (read|write)$/.test(l)).map((l) => l.trim());
  assert.ok(grants.length > 0);
  for (const g of grants) assert.equal(g, "contents: read");
  assert.match(code, /environment: \$\{\{ github\.ref_name == 'main' && 'production' \|\| 'preview' \}\}/);
  assert.match(code, /concurrency:\n {2}group: deploy-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: \$\{\{ github\.ref_name != 'main' \}\}/);
});

test("the Vercel token reaches only the steps that talk to Vercel, never install or build", () => {
  const all = steps();
  assert.ok(all.length >= 8);
  const jobEnv = code.slice(code.indexOf("\n  deploy:\n"), code.indexOf("\n    steps:\n"));
  assert.doesNotMatch(jobEnv, SECRET, "no job-level Vercel secrets");
  for (const s of all) {
    const has = SECRET.test(s.text);
    if (has) assert.ok(SECRET.test(s.env), `${s.name}: secrets only through the step's env`);
    assert.equal(has, TALKS_TO_VERCEL.includes(s.name), s.name);
    assert.doesNotMatch(s.text, /if: .*always\(\)|continue-on-error/, s.name);
  }
});

test("actions are pinned to commit SHAs and the Vercel CLI to its own lockfile, installed without scripts", () => {
  const uses = lines.filter((l) => /\buses:/.test(l));
  assert.ok(uses.length > 0);
  for (const u of uses) assert.match(u, /@[0-9a-f]{40}\b|uses: \.\/\.github\/workflows\/ci\.yml$/, u);
  assert.doesNotMatch(code, /npx|npm (i|install)\b/);
  assert.match(code, /npm ci --ignore-scripts\n/);
  assert.match(code, /npm ci --ignore-scripts --prefix \.github\/vercel-cli/);
  const cli = JSON.parse(fs.readFileSync(".github/vercel-cli/package.json", "utf8"));
  assert.match(cli.dependencies.vercel, /^\d+\.\d+\.\d+$/);
  const lock = JSON.parse(fs.readFileSync(".github/vercel-cli/package-lock.json", "utf8"));
  assert.equal(lock.packages["node_modules/vercel"].version, cli.dependencies.vercel);
});

test("the pulled environment is masked at once and never leaves the runner or reaches the log", () => {
  const all = steps();
  const pull = all.findIndex((s) => s.name === "Pull settings and environment");
  assert.match(all[pull].run, /> \/dev\/null'?$/m, "vercel pull prints nothing");
  assert.match(all[pull + 1].run, /mask-env\.mjs "\.vercel\/\.env\.\$TARGET\.local"/, "masking comes straight after the pull");
  assert.doesNotMatch(code, /upload-artifact|actions\/cache|set -x|set -o xtrace|cat \.vercel|printenv|\benv\s*$/m);
  assert.match(code, /persist-credentials: false/);
  for (const s of all) {
    // Step outputs and secrets reach a script only through env, never pasted into it, and nothing echoes a secret.
    assert.doesNotMatch(s.run, /\$\{\{/, s.name);
    assert.doesNotMatch(s.run, /(echo|printf)[^\n]*\$\{?VERCEL_(TOKEN|ORG_ID|PROJECT_ID)/, s.name);
  }
});

test("a deploy waits for the checks on the same commit, the checks get no secrets, and an old run deploys nothing", () => {
  assert.match(code, /^ {2}checks:\n(?: {4}.*\n)*? {4}uses: \.\/\.github\/workflows\/ci\.yml$/m);
  assert.match(code, /^ {2}deploy:\n {4}needs: checks$/m);
  assert.doesNotMatch(code, /secrets: inherit/);
  const ci = fs.readFileSync(".github/workflows/ci.yml", "utf8");
  assert.match(ci, /^ {2}workflow_call: \{\}$/m);
  assert.match(ci, /group: checks-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}/);
  assert.equal(steps()[1].name, "Still the newest commit on the branch");
});

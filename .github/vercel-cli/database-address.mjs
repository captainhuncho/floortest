// The database address the build's migrations use. It comes from the GitHub environment secret DATABASE_URL, because
// `vercel pull` may not hand it over. It is never printed: messages say what is wrong, not what was found.
//
//   check <production|preview> <pulled settings file>   before the build
//   built <folder>...                                    after the build, before the upload
import fs from "node:fs";
import path from "node:path";
import { decoded, mask, partsOf, unquoted } from "./parts.mjs";

const [mode, ...args] = process.argv.slice(2);
const address = process.env.DATABASE_URL ?? "";
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

const stop = (why) => {
  console.log(`${why} See docs/operations.md (Deploying).`);
  process.exit(1);
};

/** Neon's pooled and direct addresses for one database differ only by "-pooler": the same host here. */
const sameHostForm = (host) => host.trim().toLowerCase().replace("-pooler.", ".");

/**
 * The host of a postgres address, or "" if it isn't exactly one. A comma, a "#" or a second "@" is refused: the
 * database driver can read a different host from those than the URL parser does.
 */
function postgresHost(value) {
  if (/[\s,#]/.test(value) || value.split("@").length !== 2) return "";
  try {
    const u = new URL(value);
    const host = sameHostForm(u.hostname);
    return /^postgres(ql)?:$/.test(u.protocol) && HOST.test(host) ? host : "";
  } catch {
    return "";
  }
}

/** Vercel's CLI writes a Sensitive value as the text "[SENSITIVE]", so "not empty" isn't enough. */
function isHttps(value) {
  if (/\s/.test(value)) return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && HOST.test(u.hostname);
  } catch {
    return false;
  }
}

if (mode === "check") check(...args);
else if (mode === "built") built(args);
else stop(`Unknown mode "${mode}".`);

function check(target, file) {
  const productionHost = sameHostForm(process.env.PRODUCTION_DATABASE_HOST ?? "");
  // GitHub masks a secret only as a whole: hide its parts before anything can go wrong.
  const host = postgresHost(address);
  mask([address, ...partsOf(address), host, ...[host, productionHost].flatMap((h) => [h, h.split(".")[0], `${h.split(".")[0]}-pooler`])]);

  if (target !== "production" && target !== "preview") stop("The environment must be production or preview.");
  if (!address) stop(`The DATABASE_URL secret for ${target} is missing.`);
  if (!host) stop(`The DATABASE_URL secret for ${target} isn't one postgres address. Usual causes: a space, a quote mark or a line break copied with it, or the whole "psql" command instead of the address alone.`);

  // Main must never migrate the preview database, nor mobile-next the live one. The live database's host is its own
  // repository secret, so a swapped address is caught here without any host name in this repo or the log.
  if (!HOST.test(productionHost)) stop("The repository secret PRODUCTION_DATABASE_HOST is missing, or isn't a host name on its own.");
  const isProduction = host === productionHost;
  if (target === "production" && !isProduction) stop("The DATABASE_URL secret for production is not the production database.");
  if (target === "preview" && isProduction) stop("The DATABASE_URL secret for preview is the production database.");

  let lines = [];
  try {
    lines = fs.readFileSync(file, "utf8").split("\n");
  } catch {
    stop("The settings pulled from Vercel weren't found.");
  }
  const pulled = (name) =>
    lines.flatMap((l) => {
      const m = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=(.*)$`).exec(l);
      return m ? [unquoted(m[1].trim())] : [];
    });

  // A pulled address is taken out, so the build can only see the secret. A real one for another database means Vercel
  // and GitHub disagree: someone has to say which is right before anything is migrated.
  if (pulled("DATABASE_URL").some((v) => postgresHost(v) && postgresHost(v) !== host)) stop(`DATABASE_URL for ${target} names a different database in Vercel than in GitHub. Update the one that is out of date.`);

  // The build reads these two. Without them the old address's redirect and error reports would be missing, or the
  // build would fail after the migrations had run.
  const wrong = ["APP_URL", "NEXT_PUBLIC_SENTRY_DSN"].filter((name) => !pulled(name).length || !pulled(name).every(isHttps));
  if (wrong.length) stop(`Not a full https address in the settings pulled from Vercel for ${target}: ${wrong.join(", ")}. Missing, empty, or marked Sensitive there.`);

  fs.writeFileSync(file, lines.filter((l) => !/^\s*(export\s+)?DATABASE_URL\s*=/.test(l)).join("\n"));
  console.log(`The database address for ${target} is there, and so are APP_URL and NEXT_PUBLIC_SENTRY_DSN.`);
}

/** The live app reads its own address from Vercel: none may be inside the files that get uploaded. */
function built(folders) {
  if (!postgresHost(address)) stop("The DATABASE_URL secret is missing or isn't one postgres address.");
  const u = new URL(address);
  const needles = [...new Set([address, u.hostname, sameHostForm(u.hostname), u.password, decoded(u.password)])].filter((v) => v.length >= 6).map((v) => Buffer.from(v));
  let files = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, entry.name);
      // .next/cache stays on the runner, and a link's target is read where it really is.
      if (entry.isDirectory() && !at.endsWith(path.join(".next", "cache"))) walk(at);
      if (!entry.isFile()) continue;
      files++;
      const bytes = fs.readFileSync(at);
      if (needles.some((n) => bytes.includes(n))) stop(`The finished build holds part of the database address, in ${at}. Nothing was uploaded.`);
    }
  };
  try {
    folders.forEach(walk);
  } catch {
    stop("The finished build couldn't be read in full: a folder or file is missing. Nothing was uploaded.");
  }
  if (!files) stop("No finished build was found to check. Nothing was uploaded.");
  console.log(`The database address is in none of the ${files} built files.`);
}

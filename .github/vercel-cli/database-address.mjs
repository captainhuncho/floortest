// The database address the build's migrations use. It comes from the GitHub environment secret DATABASE_URL, because
// `vercel pull` may not hand it over. It is never printed: messages say what is wrong, not what was found.
//
//   check <production|preview> <pulled settings file>   before the build
//   built <folder>...                                    after the build, before the upload
import fs from "node:fs";
import path from "node:path";
import { decoded, mask, partsOf } from "./parts.mjs";

const [mode, ...args] = process.argv.slice(2);
const address = process.env.DATABASE_URL ?? "";

const stop = (why) => {
  console.log(`${why} See docs/operations.md (Deploying).`);
  process.exit(1);
};

/** Neon's pooled and direct addresses for one database differ only by "-pooler": the same host here. */
const sameHostForm = (host) => host.trim().toLowerCase().replace("-pooler.", ".");

if (mode === "check") check(...args);
else if (mode === "built") built(args);
else stop(`Unknown mode "${mode}".`);

function check(target, file) {
  const productionHost = process.env.PRODUCTION_DATABASE_HOST ?? "";
  // GitHub masks a secret only as a whole: hide its parts before anything can go wrong.
  mask([address, ...partsOf(address), sameHostForm(productionHost)]);

  if (target !== "production" && target !== "preview") stop("The environment must be production or preview.");
  if (!address) stop(`The DATABASE_URL secret is missing in the GitHub environment "${target}".`);
  let host = "";
  try {
    const u = new URL(address);
    if (/^postgres(ql)?:$/.test(u.protocol) && !/\s/.test(address)) host = sameHostForm(u.hostname);
  } catch {
    // Said below.
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) stop(`The DATABASE_URL secret in the GitHub environment "${target}" isn't one postgres address.`);
  mask([host]);

  // Main must never migrate the preview database, nor mobile-next the live one. The live database's host is its own
  // repository secret, so a swapped address is caught here without any host name in this repo or the log.
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(sameHostForm(productionHost))) stop("The repository secret PRODUCTION_DATABASE_HOST is missing, or isn't a host name on its own.");
  const isProduction = host === sameHostForm(productionHost);
  if (target === "production" && !isProduction) stop("The DATABASE_URL secret for production is not the production database.");
  if (target === "preview" && isProduction) stop("The DATABASE_URL secret for preview is the production database.");

  // A pulled copy, empty or different, is taken out, so the build can only see the secret.
  const lines = fs.readFileSync(file, "utf8").split("\n");
  const kept = lines.filter((l) => !/^\s*(export\s+)?DATABASE_URL\s*=/.test(l));
  fs.writeFileSync(file, kept.join("\n"));

  // The build reads these two and passes without them: the old address's redirect and error reports would be missing.
  const missing = ["APP_URL", "NEXT_PUBLIC_SENTRY_DSN"].filter((name) => !kept.some((l) => new RegExp(`^${name}=("[^"\\s]|[^"\\s])`).test(l)));
  if (missing.length) stop(`Not pulled from Vercel for ${target}, or empty: ${missing.join(", ")}.`);
  console.log(`The database address for ${target} is there, and so are APP_URL and NEXT_PUBLIC_SENTRY_DSN.`);
}

/** The live app reads its own address from Vercel: none may be inside the files that get uploaded. */
function built(folders) {
  if (!address) stop("The DATABASE_URL secret is missing.");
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
  folders.forEach(walk);
  if (!files) stop("No finished build was found to check.");
  console.log(`The database address is in none of the ${files} built files.`);
}

// Masks every value `vercel pull` wrote, so none of them can appear in the public Actions log (board #574).
// Values pulled from Vercel are not GitHub secrets, so GitHub would otherwise print them if a build step did.
// Prints only `::add-mask::` commands, which GitHub reads and never shows. Also masks the parts of any URL value
// (password, user, host) and the decoded form, since an error message can quote a part rather than the whole.
import fs from "node:fs";

const file = process.argv[2];
const text = fs.readFileSync(file, "utf8");
const secrets = new Set();

for (const line of text.split("\n")) {
  const m = /^[A-Za-z_][A-Za-z0-9_]*=(.*)$/.exec(line);
  if (!m) continue;
  let value = m[1];
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  value = value.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  add(value);
  try {
    const u = new URL(value);
    add(u.password);
    add(decodeURIComponent(u.password));
    add(u.username);
    add(u.host);
  } catch {
    // Not a URL.
  }
}

function add(v) {
  // Short values like "1" or "true" would blank out ordinary log text without hiding anything.
  for (const part of v.split("\n")) if (part.trim().length >= 6) secrets.add(part.trim());
}

for (const s of secrets) process.stdout.write(`::add-mask::${s}\n`);
console.log(`Masked ${secrets.size} value(s) from ${file}.`);

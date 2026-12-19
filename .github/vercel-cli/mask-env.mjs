// Masks every value `vercel pull` wrote, so none of them can appear in the public Actions log (board #574).
// Values pulled from Vercel are not GitHub secrets, so GitHub would otherwise print them if a build step did.
// Prints only `::add-mask::` commands, which GitHub reads and never shows. Also masks the parts of any URL value
// (password, user, host) and the decoded form, since an error message can quote a part rather than the whole.
import fs from "node:fs";
import { mask, maskable, partsOf } from "./parts.mjs";

const file = process.argv[2];
const values = [];

for (const line of fs.readFileSync(file, "utf8").split("\n")) {
  const m = /^[A-Za-z_][A-Za-z0-9_]*=(.*)$/.exec(line);
  if (!m) continue;
  let value = m[1];
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  value = value.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  values.push(value, ...partsOf(value));
}

mask(values);
console.log(`Masked ${maskable(values).length} value(s) from ${file}.`);

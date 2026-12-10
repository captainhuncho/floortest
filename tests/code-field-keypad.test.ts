import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Fields that take a two-step code also take a recovery code, which has letters: a phone's number pad can't type it.
// So every code field opens the text keyboard with no auto-capitals, except the fields listed here, which only ever
// take a 6-digit code (emailed codes, and the authenticator set-up step).
const SIX_DIGIT_ONLY = new Set([
  "src/app/[handle]/EmailCode.tsx",
  "src/app/receipt/[token]/ShowDetails.tsx",
  "src/app/c/[token]/Gate.tsx",
  "src/app/(auth)/login/code/enter/page.tsx",
  "src/app/dashboard/settings/TwoFactor.tsx#setup",
]);

const root = new URL("..", import.meta.url).pathname;
const files = (dir: string): string[] =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith(".tsx") ? [path.join(dir, e.name)] : [],
  );

/** Each code field in the app: a JSX <input …/> or an AuthForm field object that asks for a one-time code. */
function codeFields() {
  const out: { where: string; text: string }[] = [];
  for (const f of files("src")) {
    const src = fs.readFileSync(path.join(root, f), "utf8");
    // AuthForm itself is checked below: its one input serves every field object.
    if (f !== "src/app/(auth)/AuthForm.tsx")
      for (const m of src.matchAll(/<input\b[\s\S]*?\/>/g)) if (m[0].includes('"one-time-code"')) out.push({ where: f, text: m[0] });
    for (const m of src.matchAll(/\{[^{}]*autoComplete: "one-time-code"[^{}]*\}/g)) out.push({ where: f, text: m[0] });
  }
  return out;
}

test("every code field opens the text keyboard with no auto-capitals, unless it only ever takes 6 digits", () => {
  const fields = codeFields();
  assert.ok(fields.length >= 15, `found the code fields (${fields.length})`);
  for (const { where, text } of fields) {
    const numeric = /inputMode(=|: )"numeric"/.test(text);
    const key = where === "src/app/dashboard/settings/TwoFactor.tsx" && /maxLength=\{7\}/.test(text) ? `${where}#setup` : where;
    if (SIX_DIGIT_ONLY.has(key)) {
      assert.ok(numeric, `${key} keeps the number pad`);
      continue;
    }
    assert.ok(!numeric, `${where}: no number pad on a field that takes recovery codes\n${text}`);
    // AuthForm adds autoCapitalize="none" to its one-time-code fields itself.
    if (text.startsWith("<input")) {
      assert.match(text, /autoCapitalize="none"/, `${where}: no auto-capitals\n${text}`);
      assert.match(text, /autoCorrect="off"/, `${where}: no autocorrect\n${text}`);
      assert.match(text, /spellCheck=\{false\}/, `${where}: no spellcheck\n${text}`);
    }
  }
});

test("AuthForm turns off capitals and corrections on its code fields", () => {
  const src = fs.readFileSync(path.join(root, "src/app/(auth)/AuthForm.tsx"), "utf8");
  const spread = src.slice(src.indexOf('f.autoComplete === "one-time-code"'));
  assert.ok(src.includes('f.autoComplete === "one-time-code"'), "AuthForm picks out code fields");
  for (const attr of [/autoCapitalize: "none"/, /autoCorrect: "off"/, /spellCheck: false/]) assert.match(spread.slice(0, 200), attr);
});

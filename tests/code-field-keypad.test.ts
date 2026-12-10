import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// Fields that take a two-step code also take a recovery code, which has letters: a phone's number pad can't type it.
// So they open the text keyboard, with no auto-capitals or corrections. Fields for emailed 6-digit codes and the
// set-up code (authenticator only) keep the number pad.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const RECOVERY_FIELDS = [
  "src/app/dashboard/settings/(index)/SettingsMenu.tsx",
  "src/app/dashboard/settings/ConfirmItsYou.tsx",
  "src/app/dashboard/settings/Passkeys.tsx",
  "src/app/dashboard/settings/EmailForm.tsx",
  "src/app/dashboard/settings/SecurityForm.tsx",
  "src/app/dashboard/settings/DeleteAccount.tsx",
];

test("every settings field that takes a recovery code opens the text keyboard, uncapitalised", () => {
  for (const p of RECOVERY_FIELDS) {
    const src = read(p);
    assert.ok(src.includes("one-time-code"), `${p} has a code field`);
    assert.doesNotMatch(src, /inputMode="numeric"/, `${p} has no number pad`);
    assert.match(src, /inputMode="text"/, `${p} opens the text keyboard`);
    assert.match(src, /autoCapitalize="none"/, `${p} turns off auto-capitals`);
  }
});

test("the sign-in two-step step opens the text keyboard, and AuthForm turns off capitals for code fields", () => {
  const verify = read("src/app/(auth)/login/verify/page.tsx");
  assert.doesNotMatch(verify, /inputMode: "numeric"/);
  assert.match(verify, /inputMode: "text"/);
  assert.match(read("src/app/(auth)/AuthForm.tsx"), /f\.autoComplete === "one-time-code" \? \{ autoCapitalize: "none"/);
});

test("emailed 6-digit codes and the set-up code keep the number pad", () => {
  assert.match(read("src/app/dashboard/settings/TwoFactor.tsx"), /inputMode="numeric"/);
  assert.match(read("src/app/(auth)/login/code/enter/page.tsx"), /inputMode: "numeric"/);
});

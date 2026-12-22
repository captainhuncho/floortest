import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { agreeTerms } from "./agree-terms";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The confirm-your-email line on the Floor and Send names an address, so it shows on a person's own desk only.
process.env.DATA_DIR = testDataDir("ft-confirm-email-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

// Files for the browser need its React build; the pages only pass them props, so each stands in as empty parts.
registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    if (!found.url.startsWith("file:") || !found.url.includes("/src/")) return found;
    const source = readFileSync(fileURLToPath(found.url.split("?")[0]), "utf8");
    if (!/^\s*["']use client["']/.test(source)) return found;
    const names = [...source.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]);
    return { url: `data:text/javascript,${names.map((n) => `export const ${n} = () => null;`).join("")}`, shortCircuit: true };
  },
});

const IP = "203.0.113.96";
const T = Date.now();
type Jar = Map<string, string>;

async function person(name: string, confirmed: boolean) {
  const { q } = await import("../src/lib/db");
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'team', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `${name}@example.test`, name, `confirmline${name}`, T, confirmed ? T : null, T,
  ))!.id);
  await agreeTerms(id);
  const jar: Jar = new Map();
  const { createSession } = await import("../src/lib/auth");
  await inRequest(jar, IP, () => createSession(id));
  return { id, jar };
}

/** Everything the page sends, as text: what shows and what it hands to its client parts. */
async function sent(jar: Jar, open: () => Promise<unknown>) {
  const { answer } = await inRequest(jar, IP, open, { dropAfter: true });
  assert.ok(answer, "the page opens");
  return JSON.stringify(answer);
}

test("the confirm-your-email line shows on your own desk, never on a team's", async () => {
  const { q } = await import("../src/lib/db");
  for (const key of ["teams", "send_music"]) await q.run("INSERT INTO switches (key, on_, updated_at) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", key, T);
  const [owner, member, admin] = [await person("olive", false), await person("mina", true), await person("ada", true)];
  const { setDesk } = await import("../src/lib/auth");
  for (const [who, role] of [[member, "member"], [admin, "admin"]] as const) {
    await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", owner.id, who.id, role, T);
    await inRequest(who.jar, IP, () => setDesk(owner.id));
  }
  const { default: Floor } = await import("../src/app/dashboard/floor/page");
  const { default: Send } = await import("../src/app/dashboard/send/page");
  const floor = (jar: Jar) => sent(jar, () => Floor({ searchParams: Promise.resolve({}) }));
  const send = (jar: Jar) => sent(jar, () => Send({ searchParams: Promise.resolve({ all: "1" }) }));

  for (const open of [floor, send]) assert.ok((await open(owner.jar)).includes('"email":"olive@example.test"'), "the owner is asked to confirm their own address");
  for (const who of [member, admin]) assert.ok(!(await floor(who.jar)).includes("olive@example.test"), "the Floor sends a teammate no address");
  assert.ok(!(await send(admin.jar)).includes("olive@example.test"), "nor does the full list of sends");
});

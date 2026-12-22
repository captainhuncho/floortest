import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

// A sender's email on the desk is read one way: through src/lib/sender-email.ts, with the reader's own role. This reads
// the source of the dashboard, the app's routes and the code they share, and fails when a file reads it another way, so a
// new screen or query has to use that file or be added below with its reason.
// What it can't tell by reading text (which rows a page is given, how a search counts) is in tests/sender-email.test.ts.

const ROOT = path.join(__dirname, "..");
const SCANNED = ["src/app/dashboard", "src/app/api/v1", "src/lib"];
const HOME = "src/lib/sender-email.ts";

/** Files that use the real address, and what for. None of them shows it to a teammate. */
const USES_ADDRESS: Record<string, string> = {
  "src/lib/desk.ts": "ownedSender: one sender the desk owns, for the callers listed below",
  "src/app/dashboard/settings/receiving/page.tsx": "the blocked senders, for the owner and A&R / Admins only (checked below)",
  "src/lib/review.ts": "emails the sender",
  "src/lib/send-receipts.ts": "emails the sender",
  "src/lib/stems.ts": "emails the sender, and checks who sends stems",
  "src/lib/held-uploads.ts": "emails the sender",
  "src/lib/senderLink.ts": "emails the sender a link to their own sends",
  "src/lib/intake.ts": "takes an upload in: finds or makes the sender",
  "src/lib/accounts.ts": "an email change: links the desk's own sender entry to the account",
  "src/lib/project-track-actions.ts": "makes the desk's own sender entry",
  "src/lib/sent.ts": "a sender's own list of sends",
  "src/lib/receipt.ts": "a sender's own receipt",
  "src/lib/privacy.ts": "a person's own copy of their data, and erasing it",
  "src/lib/account-deletion.ts": "an account's own copy of its data",
  "src/lib/ops-signals.ts": "FloorTest staff only",
};

/** Files that call ownedSender to send, save or check ownership. */
const CALLS_OWNED_SENDER = [
  "src/app/api/v1/contacts/[id]/block/route.ts",
  "src/app/api/v1/contacts/[id]/notes/route.ts",
  "src/app/api/v1/contacts/[id]/reply/route.ts",
  "src/app/api/v1/settings/receiving/unblock/route.ts",
  "src/app/api/v1/tracks/[id]/note/route.ts",
  "src/app/api/v1/tracks/[id]/reply/route.ts",
  "src/app/dashboard/actions/report.ts",
  "src/app/dashboard/actions/review.ts",
  "src/lib/app-replies.ts",
  "src/lib/prepare-actions.ts",
];

/** Files that show one contact: they take the person from ownedSender and the email from senderEmailFor. */
const SHOWS_CONTACT = ["src/app/api/v1/contacts/[id]/route.ts", "src/app/dashboard/contacts/[id]/page.tsx"];

type Found = { address: string[]; misuse: string[]; ownedSender: boolean; handsOn: string[] };

/** Everything one file does with a sender's email. Comments aren't read; a template is read whole, `${}` parts included. */
function read(name: string, source: string): Found {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: Found = { address: [], misuse: [], ownedSender: false, handsOn: [] };
  const usesHome = /from ["'][^"']*\/sender-email["']/.test(source);
  const people = new Set<string>();
  const names = (n: ts.Node | undefined): n is ts.Identifier => !!n && ts.isIdentifier(n) && people.has(n.text);

  const sql = (text: string) => {
    // Another table called `s` here (link visits, newsletter addresses) isn't senders.
    const senders = /\b(?:FROM|JOIN|INTO|UPDATE)\s+senders\b/.test(text);
    const otherS = !senders && /(?:\b(?:FROM|JOIN)\s+\w+|\))\s+(?:AS\s+)?s\b/.test(text);
    const plain = text.replace(/\$\{[^{}]*\}/g, "");
    if (/\bsenders\.email\b/.test(text) || (/\bs\.email\b/.test(text) && !otherS)) found.address.push(text);
    else if (senders && /(?<!\.|\bAS\s+)\bemail\b/.test(plain)) found.address.push(text);
    else if (senders && /\bs\.\*|jsonb?\w*\(\s*s\s*\)|\bSELECT\s+\*/i.test(text)) found.address.push(text);
    // By any other name the checks above wouldn't see it.
    if (/\b(?:FROM|JOIN)\s+senders\s+(?:AS\s+)?(?!(?:s|AS|WHERE|ON|ORDER|GROUP|LIMIT|LEFT|JOIN)\b)\w/.test(text)) found.misuse.push(`senders not called s: ${text}`);
  };

  const collect = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && /\bownedSender\(/.test(n.initializer.getText())) people.add(n.name.text);
    ts.forEachChild(n, collect);
  };
  collect(file);

  const visit = (n: ts.Node, inTemplate: boolean) => {
    const text = ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n) ? n.getText().slice(1, -1) : null;
    if (text !== null && !inTemplate) {
      sql(text);
      if (usesHome && ts.isStringLiteral(n) && text.includes("${")) found.misuse.push(`written into the query as text: ${text}`);
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      if (n.expression.text === "ownedSender") found.ownedSender = true;
      // The role is the signed-in person's: user.role, desk.role, u.role. Never a fixed one.
      if (n.expression.text === "senderEmailSql" && !(n.arguments.length === 1 && /^\w+\.role$/.test(n.arguments[0].getText()))) found.misuse.push(`role not the reader's: ${n.getText()}`);
    }
    // The person's email, or the whole person, going anywhere: an argument, a prop, a field, a spread, an answer.
    if (ts.isPropertyAccessExpression(n) && names(n.expression) && n.name.text === "email") found.handsOn.push(n.getText());
    if (ts.isIdentifier(n) && names(n)) {
      const p = n.parent;
      const whole =
        (ts.isCallExpression(p) && p.arguments.includes(n)) || ts.isJsxExpression(p) || ts.isShorthandPropertyAssignment(p) || (ts.isPropertyAssignment(p) && p.initializer === n) ||
        ts.isSpreadAssignment(p) || ts.isJsxSpreadAttribute(p) || ts.isReturnStatement(p) || ts.isArrayLiteralExpression(p) || (ts.isVariableDeclaration(p) && p.initializer === n);
      if (whole) found.handsOn.push(p.getText());
    }
    ts.forEachChild(n, (c) => visit(c, inTemplate || ts.isTemplateExpression(n)));
  };
  visit(file, false);
  return found;
}

const files = SCANNED.flatMap((dir) =>
  (fs.readdirSync(path.join(ROOT, dir), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => path.posix.join(dir, f.split(path.sep).join("/"))),
).filter((f) => f !== HOME);
const source = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const all = new Map(files.map((f) => [f, read(f, source(f))]));
const where = (test: (r: Found) => boolean) => [...all].filter(([, r]) => test(r)).map(([f]) => f).sort();

test("only the listed files read a sender's address themselves; every other one goes through sender-email.ts", () => {
  assert.ok(files.length > 300, "the source is being read");
  assert.deepEqual(where((r) => r.address.length > 0), Object.keys(USES_ADDRESS).sort());
});

test("sender-email.ts is given the reader's own role, inside a template, for a table called s", () => {
  assert.deepEqual([...all].flatMap(([f, r]) => r.misuse.map((m) => `${f}: ${m}`)), []);
  assert.ok(where(() => true).some((f) => /\bsenderEmailSql\(/.test(source(f))), "it is in use");
});

test("ownedSender has only the callers listed, and a contact's page takes the email from senderEmailFor", () => {
  assert.deepEqual(where((r) => r.ownedSender), [...CALLS_OWNED_SENDER, ...SHOWS_CONTACT].sort());
  for (const f of SHOWS_CONTACT) {
    assert.deepEqual(all.get(f)!.handsOn, [], f);
    assert.match(source(f), /\bsenderEmailFor\(/, f);
  }
});

test("the blocked senders' page opens for the owner and A&R / Admins only", () => {
  assert.match(source("src/app/dashboard/settings/receiving/page.tsx"), /const user = await requireRole\("admin"\);\s+const blocked = await q\.all<Sender>\(/);
});

test("the check itself sees each way round it, and passes the right way", () => {
  const use = 'import { senderEmailSql } from "@/lib/sender-email";\n';
  const address = [
    'q.all("SELECT s.id, s.email FROM tracks t JOIN senders s ON s.id = t.sender_id")',
    "q.all(`SELECT s.id FROM senders s WHERE s.email ILIKE ?`)",
    'const sort = "lower(s.email) ASC";',
    "q.all(`SELECT s.id FROM senders s ${find ? `WHERE s.email ILIKE ?` : \"\"}`)",
    "q.get(`SELECT json_build_object('email', s.email) FROM senders s`)",
    'q.get("SELECT senders.email FROM senders")',
    'q.get("SELECT id, email FROM senders WHERE id = ?")',
    'q.count("SELECT COUNT(*) FROM senders WHERE lower(email) = ?")',
    'q.get("SELECT * FROM senders WHERE id = ?")',
    "q.all(`SELECT s.*, t.title FROM tracks t JOIN senders s ON s.id = t.sender_id`)",
    'q.all("SELECT to_jsonb(s) FROM senders s")',
  ];
  for (const code of address) assert.equal(read("a.ts", code).address.length, 1, code);
  const misuse = [
    `${use}const e = senderEmailSql("owner");`,
    `${use}const e = senderEmailSql(admin ? "admin" : user.role);`,
    `${use}q.all("SELECT s.id, \${email} FROM senders s");`,
    'q.all("SELECT x.email FROM senders x")',
    'q.all("SELECT x.email FROM tracks t JOIN senders AS x ON x.id = t.sender_id")',
  ];
  for (const code of misuse) assert.equal(read("a.ts", code).misuse.length, 1, code);
  const got = "const s = id ? await ownedSender(u, id) : undefined;\n";
  for (const code of ["json({ email: s.email })", "json({ ...s })", "json({ s })", "json({ contact: s })", "json(s)", "const c = <Card sender={s} />", "const c = <Card {...s} />", "const c = <p>{s.email}</p>"]) {
    const r = read("a.tsx", got + code);
    assert.ok(r.ownedSender);
    assert.equal(r.handsOn.length, 1, code);
  }
  const fine = [
    `${use}const email = senderEmailSql(user.role); q.all(\`SELECT s.id, \${email} AS email FROM senders s WHERE \${email} ILIKE ?\`);`,
    `${use}q.all(\`SELECT CASE WHEN t.project_track_id IS NOT NULL THEN '' ELSE \${senderEmailSql(user.role)} END AS sender_email FROM tracks t JOIN senders s ON s.id = t.sender_id\`);`,
    'q.all("SELECT s.id, s.name FROM senders s WHERE s.user_id = ?")',
    'q.all("SELECT s.email FROM link_sessions s WHERE s.link_id = ?")',
    'q.all("SELECT u.email, s.name FROM senders s JOIN users u ON u.id = s.user_id")',
    "// SELECT s.email FROM senders s",
    `${got}if (!s) notFound(); json({ id: s.id, name: s.name, email: await senderEmailFor(u, s.id) });`,
  ];
  for (const code of fine) {
    const r = read("a.ts", code);
    assert.deepEqual([r.address, r.misuse, r.handsOn], [[], [], []], code);
  }
});

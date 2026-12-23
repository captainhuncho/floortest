import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agreeTerms } from "./agree-terms";
import { stubBrowserParts } from "./browser-parts";
import { inRequest } from "./request-scope";
import { testDataDir } from "./test-db";
import { linkCopied, linkName, linkNotCopied, linkPausedNotice, linkState, linkUnchanged, pauseWords, teamDesk, theLink } from "../src/app/dashboard/linkWords";

// A team desk's link is named by the desk; your own stays "your link" (owner, 23 Dec).
process.env.DATA_DIR = testDataDir("ft-link-words-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.VERCEL_ENV;

stubBrowserParts();

const IP = "203.0.113.96";
const AMA = "Ama Serwaa";
const source = (file: string) => readFileSync(new URL(`../src/app/dashboard/${file}`, import.meta.url), "utf8");

test("on your own desk every line stays as it was", () => {
  assert.equal(teamDesk({ id: 1, actor_id: 1, name: AMA }), null);
  assert.deepEqual([linkName(null), theLink(null)], ["Your link", "your link"]);
  assert.equal(linkCopied(null), "Your link is copied. Paste it anywhere.");
  assert.equal(linkNotCopied(null, "floortest.app/ama"), "Couldn't copy. Your link is floortest.app/ama");
  assert.equal(linkUnchanged(null), "Your link didn't change. Check your connection and try again.");
  assert.equal(linkPausedNotice(null), "Your link is paused. Turn it back on in Settings");
  assert.equal(linkState(null, false), "Open. Anyone with your link can send you tracks.");
  assert.equal(linkState(null, true), "Paused. Senders see you're on a break");
  assert.deepEqual(pauseWords(null, { paused: false, until: null }), {
    title: "Pause your link", status: "Senders see you're on a break", field: "Message on your link", saved: "Saved. Your link shows your message.",
  });
  assert.equal(pauseWords(null, { paused: true, until: null }).status, "Senders see you're away");
  assert.equal(pauseWords(null, { paused: true, until: "14 Jan" }).status, "Back on 14 Jan · senders see you're away");
});

test("on a team's desk the link is named by the desk, in full", () => {
  const desk = teamDesk({ id: 1, actor_id: 2, name: AMA });
  assert.equal(desk, AMA, "the whole name, not its first word");
  assert.deepEqual([linkName(desk), theLink(desk)], ["Ama Serwaa's link", "the link"]);
  assert.equal(linkCopied(desk), "The link is copied. Paste it anywhere.");
  assert.equal(linkNotCopied(desk, "floortest.app/ama-serwaa"), "Couldn't copy. The link is floortest.app/ama-serwaa");
  assert.equal(linkUnchanged(desk), "The link didn't change. Check your connection and try again.");
  assert.equal(linkPausedNotice(desk), "Ama Serwaa's link is paused. Turn it back on in Settings");
  assert.equal(linkState(desk, false), "Open. Anyone with the link can send tracks.");
  assert.equal(linkState(desk, true), "Paused. Senders see Ama Serwaa is on a break");
  assert.deepEqual(pauseWords(desk, { paused: false, until: null }), {
    title: "Pause Ama Serwaa's link", status: "Senders see Ama Serwaa is on a break", field: "Message on the link", saved: "Saved. The link shows the message.",
  });
  assert.equal(pauseWords(desk, { paused: true, until: null }).status, "Senders see Ama Serwaa is away");
  assert.equal(pauseWords(desk, { paused: true, until: "14 Jan" }).status, "Back on 14 Jan · senders see Ama Serwaa is away");
});

test("switching desk changes the pause row's name and address together, and what an empty Activity says", async () => {
  const { q } = await import("../src/lib/db");
  const { createSession, setDesk } = await import("../src/lib/auth");
  const { default: Settings } = await import("../src/app/dashboard/settings/(index)/page");
  const { default: Activity } = await import("../src/app/dashboard/activity/page");
  const T = Date.now() - 1_000_000;
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", T);
  const person = async (name: string, handle: string) => {
    const id = Number((await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'team', 'dj', 'UTC', ?, ?, ?) RETURNING id",
      `${handle}@example.test`, name, handle, T, T, T,
    ))!.id);
    await agreeTerms(id);
    return id;
  };
  const [ama, kofi] = [await person(AMA, "linkwordsama"), await person("DJ Kofi", "linkwordskofi")];
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'admin', ?)", ama, kofi, T);
  const jar = new Map<string, string>();
  await inRequest(jar, IP, () => createSession(kofi));
  const row = async () => {
    const { answer } = await inRequest(jar, IP, () => Settings(), { dropAfter: true });
    const found = JSON.stringify(answer).match(/"desk":(null|"[^"]*"),"address":"[^"]*\/([^"/]+)"/);
    assert.ok(found, "the page has its pause row");
    return [JSON.parse(found[1]), found[2]];
  };
  const activity = async () => JSON.stringify((await inRequest(jar, IP, () => Activity({ searchParams: Promise.resolve({ f: "intake" }) }), { dropAfter: true })).answer);
  assert.deepEqual(await row(), [null, "linkwordskofi"]);
  const own = await activity();
  assert.ok(own.includes("arrive through your link.") && own.includes('"label":"Share your link"'));
  await inRequest(jar, IP, () => setDesk(ama));
  assert.deepEqual(await row(), [AMA, "linkwordsama"]);
  const team = await activity();
  assert.ok(team.includes("arrive through the link.") && team.includes('"label":"Share the link"') && !team.includes("your link"));
});

test("no page a team's desk shares says your link, except the tour, tips and your own account", () => {
  // Comments aside, these files take their words from linkWords, so a team's desk never reads "your link".
  const files = ["Sidebar.tsx", "floor/page.tsx", "floor/FloorClient.tsx", "floor/LinkCard.tsx", "list/SubmissionsList.tsx", "activity/page.tsx", "analytics/page.tsx", "contacts/[id]/page.tsx", "collections/page.tsx", "collections/[id]/page.tsx", "collections/CollectionForms.tsx", "settings/receiving/page.tsx"];
  for (const file of files) assert.doesNotMatch(source(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/ .*$/gm, "").replace('desk ? `${desk}’s link` : "Your link"', ""), /\byour link\b/i, file);
});

test("the switch says the address too, and a long name wraps", () => {
  const row = source("settings/(index)/PauseRow.tsx");
  assert.ok(row.includes("label={desk ? `${words.title}, ${address}` : words.title}"));
  assert.equal(row.match(/block wrap-anywhere/g)?.length, 2);
  assert.ok(source("floor/LinkCard.tsx").includes("`${DESK_EYE} wrap-anywhere`"));
});

test("the security page has one name on the website: Sign-in and security", () => {
  const page = source("settings/security/page.tsx");
  assert.ok(page.includes('title: "Sign-in and security — FloorTest"') && page.includes('<PageTitle title="Sign-in and security"'));
  assert.ok(source("settings/SettingsNav.tsx").includes('title: "Sign-in and security"'));
  assert.ok(source("settings/(index)/page.tsx").includes('title="Sign-in and security"'));
  assert.ok(source("settings/team/page.tsx").includes("Turn it on under Sign-in and security"));
  assert.ok(source("../../lib/tour.ts").includes('link: "Open Sign-in and security"'));
  assert.ok(source("../(auth)/login/google/page.tsx").includes("Settings → Sign-in and security"));
});

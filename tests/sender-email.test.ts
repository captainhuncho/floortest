import { test } from "node:test";
import assert from "node:assert/strict";
import { agreeTerms } from "./agree-terms";
import { stubBrowserParts } from "./browser-parts";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Tracks a desk adds itself are filed under a sender entry with the owner's name and email. The owner and A&R / Admins
// read that email; a Member gets the entry by name, on every page, search and app route that lists senders.
process.env.DATA_DIR = testDataDir("ft-sender-email-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

stubBrowserParts();

const IP = "203.0.113.96";
const T = Date.now();
const OWNER = "olive@example.test";
const EARLIER = "olive-earlier@example.test";
const SENDER = "sam@send.test";
type Jar = Map<string, string>;

async function person(name: string, twoStep = true) {
  const { q } = await import("../src/lib/db");
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'team', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `${name}@example.test`, name, `senderemail${name}`, T, T, twoStep ? T : null,
  ))!.id);
  await agreeTerms(id);
  const jar: Jar = new Map();
  const { createSession } = await import("../src/lib/auth");
  await inRequest(jar, IP, () => createSession(id));
  return { id, jar };
}
type Person = Awaited<ReturnType<typeof person>>;

/**
 * A desk with a Member, an A&R / Admin with two-step and one without, and three sender entries with a track each: the
 * owner's by account (kept from an earlier address), the owner's by address, and a real sender.
 * Their names are nothing like the addresses: the top search also finds names that are close to the words.
 */
async function world() {
  const { q } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", T);
  const [owner, member, admin, plainAdmin] = [await person("olive"), await person("mina"), await person("ada"), await person("abe", false)];
  const { setDesk } = await import("../src/lib/auth");
  for (const [who, role] of [[member, "member"], [admin, "admin"], [plainAdmin, "admin"]] as const) {
    await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", owner.id, who.id, role, T);
    await inRequest(who.jar, IP, () => setDesk(owner.id));
  }
  const collection = Number((await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Warm up', ?) RETURNING id", owner.id, T))!.id);
  const entry = async (email: string, name: string, accountId: number | null) => {
    const sender = Number((await q.get<{ id: number }>(
      "INSERT INTO senders (user_id, email, name, created_at, verified_at, account_id) VALUES (?, ?, ?, ?, ?, ?) RETURNING id", owner.id, email, name, T, T, accountId,
    ))!.id);
    const track = Number((await q.get<{ id: number }>(
      "INSERT INTO tracks (user_id, sender_id, collection_id, token, title, artist, original_name, mime, size, created_at, file_key, message) VALUES (?, ?, ?, ?, ?, 'Artist', 't.wav', 'audio/wav', 1, ?, ?, '') RETURNING id",
      owner.id, sender, collection, `tok-${sender}`, `${name} groove`, T, `audio/${sender}.wav`,
    ))!.id);
    return { sender, track };
  };
  return {
    owner, member, admin, plainAdmin, collection,
    own: [await entry(EARLIER, "Monday Crates", owner.id), await entry(OWNER, "Friday Crates", null)],
    sent: await entry(SENDER, "Sam Sender", null),
  };
}
let made: ReturnType<typeof world> | undefined;
const desk = () => (made ??= world());

const answerOf = async (who: Person, fn: () => unknown) => {
  const { answer } = await inRequest(who.jar, IP, async () => fn(), { dropAfter: true });
  assert.ok(answer, "it answers");
  return answer;
};
const userOf = async (who: Person) => {
  const { requireUser } = await import("../src/lib/auth");
  return (await answerOf(who, () => requireUser())) as Awaited<ReturnType<typeof requireUser>>;
};

/** Each page that shows senders, as the text it sends. */
const pages = {
  contacts: async (who: Person) => {
    const { default: Page } = await import("../src/app/dashboard/contacts/page");
    return JSON.stringify(await answerOf(who, () => Page({ searchParams: Promise.resolve({}) } as never)));
  },
  contact: async (who: Person, id: number) => {
    const { default: Page } = await import("../src/app/dashboard/contacts/[id]/page");
    return JSON.stringify(await answerOf(who, () => Page({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({}) } as never)));
  },
  collection: async (who: Person, id: number) => {
    const { default: Page } = await import("../src/app/dashboard/collections/[id]/page");
    return JSON.stringify(await answerOf(who, () => Page({ params: Promise.resolve({ id: String(id) }) } as never)));
  },
  // The Queue hands over to the list, a server part of its own, so the list is opened as well: its rows are what is sent.
  queue: async (who: Person, sp: Record<string, string>) => {
    const { default: Page } = await import("../src/app/dashboard/review/page");
    const { SubmissionsList } = await import("../src/app/dashboard/list/SubmissionsList");
    const page = (await answerOf(who, () => Page({ searchParams: Promise.resolve({ view: "queue", s: "all", ...sp }) } as never))) as { type: unknown; props: never };
    assert.equal(page.type, SubmissionsList, "the Queue is the list");
    return JSON.stringify(await answerOf(who, () => SubmissionsList(page.props)));
  },
  // One track's full review, with the tracks around it.
  review: async (who: Person, sp: Record<string, string>) => {
    const { default: Page } = await import("../src/app/dashboard/review/page");
    return JSON.stringify(await answerOf(who, () => Page({ searchParams: Promise.resolve({ view: "queue", full: "1", s: "all", ...sp }) } as never)));
  },
  list: async (who: Person, sp: Record<string, string>) => {
    const { SubmissionsList } = await import("../src/app/dashboard/list/SubmissionsList");
    const user = await userOf(who);
    return JSON.stringify(await answerOf(who, () => SubmissionsList({ user, sp: { s: "all", ...sp } as never })));
  },
};

test("a Member's pages show the desk's own entry by name; the owner and an A&R / Admin with two-step read its email", async () => {
  const w = await desk();
  const seen = async (who: Person) => ({
    contacts: await pages.contacts(who),
    collection: await pages.collection(who, w.collection),
    list: await pages.list(who, {}),
    "contact, by account": await pages.contact(who, w.own[0].sender),
    "contact, by address": await pages.contact(who, w.own[1].sender),
    "queue, by account": await pages.queue(who, { t: String(w.own[0].track) }),
    "queue, by address": await pages.queue(who, { t: String(w.own[1].track) }),
    "review, by account": await pages.review(who, { t: String(w.own[0].track) }),
    "review, by address": await pages.review(who, { t: String(w.own[1].track) }),
  });
  // The entry (or both, on a page that lists them) each page is about.
  const about = (where: string) => [
    { name: "Monday Crates", email: EARLIER, on: !where.endsWith("by address") },
    { name: "Friday Crates", email: OWNER, on: !where.endsWith("by account") },
  ].filter((entry) => entry.on);
  for (const who of [w.member, w.plainAdmin])
    for (const [where, text] of Object.entries(await seen(who))) {
      for (const { name } of about(where)) assert.ok(text.includes(name), `${where}: ${name} is there`);
      assert.ok(!text.includes(OWNER) && !text.includes(EARLIER), `${where}: without its email`);
    }
  for (const who of [w.owner, w.admin])
    for (const [where, text] of Object.entries(await seen(who)))
      for (const { name, email } of about(where)) assert.ok(text.includes(email), `${where}: ${name} with its own email`);
});

test("a Member still reads a sender's email", async () => {
  const w = await desk();
  for (const text of [
    await pages.contacts(w.member), await pages.collection(w.member, w.collection), await pages.list(w.member, {}),
    await pages.contact(w.member, w.sent.sender), await pages.queue(w.member, { t: String(w.sent.track) }),
    await pages.review(w.member, { t: String(w.sent.track) }),
  ]) assert.ok(text.includes(SENDER));
});

test("a track the list opens by its link carries the same email as the list", async () => {
  const w = await desk();
  // The list is narrowed to another sender, so the track named by the link is read by itself.
  for (const [i, address] of [EARLIER, OWNER].entries()) {
    const narrowed = { sender: String(w.sent.sender) };
    const opened = { ...narrowed, t: String(w.own[i].track) };
    const title = ["Monday Crates groove", "Friday Crates groove"][i];
    for (const who of [w.owner, w.admin, w.member, w.plainAdmin]) {
      assert.ok(!(await pages.list(who, narrowed)).includes(title), "the narrowed list leaves it out");
      const text = await pages.list(who, opened);
      assert.ok(text.includes(title), "the link opens it");
      assert.equal(text.includes(address), who === w.owner || who === w.admin);
    }
  }
});

test("the website's top search gives a Member the desk's own entry with an empty email", async () => {
  const w = await desk();
  const { quickSearch } = await import("../src/app/dashboard/actions/desk");
  for (const who of [w.owner, w.admin, w.member, w.plainAdmin]) {
    const runsDesk = who === w.owner || who === w.admin;
    const found = async (words: string) =>
      ((await answerOf(who, () => quickSearch(words))) as Awaited<ReturnType<typeof quickSearch>>).filter((h) => h.kind === "contact").map((h) => [h.title, h.detail]);
    // Both of the desk's own entries: the search also finds names close to the words.
    assert.deepEqual(await found("Friday Crates"), [["Friday Crates", runsDesk ? OWNER : ""], ["Monday Crates", runsDesk ? EARLIER : ""]]);
    assert.deepEqual(await found("olive@exam"), runsDesk ? [["Friday Crates", OWNER]] : []);
    assert.deepEqual(await found("sam@send"), [["Sam Sender", SENDER]], "a sender's email is found and shown");
  }
});

test("searching by the owner's email finds the entry for the people who run the desk only", async () => {
  const w = await desk();
  const { searchDesk } = await import("../src/lib/search");
  const { contactRows } = await import("../src/lib/contacts-list");
  for (const who of [w.owner, w.admin, w.member, w.plainAdmin]) {
    const user = await userOf(who);
    const runsDesk = who === w.owner || who === w.admin;
    // The whole address, and a part of it that isn't in the name.
    for (const [address, name] of [[EARLIER, "Monday Crates"], ["earlier@example", "Monday Crates"], [OWNER, "Friday Crates"], ["olive@exam", "Friday Crates"]]) {
      const people = (await searchDesk(user, address)).filter((h) => h.kind === "contact" && h.title === name);
      assert.equal(people.length, runsDesk ? 1 : 0, `top search, ${user.role}`);
      const rows = await contactRows(user, { search: address, limit: 50 });
      assert.deepEqual(rows.map((r) => r.name), runsDesk ? [name] : [], `Contacts, ${user.role}`);
      assert.equal((await pages.queue(who, { q: address })).includes(`${name} groove`), runsDesk, `Queue, ${user.role}`);
      assert.equal((await pages.review(who, { q: address })).includes(`${name} groove`), runsDesk, `full review, ${user.role}`);
    }
    const byName = (await searchDesk(user, "Friday Crates")).find((h) => h.kind === "contact" && h.title === "Friday Crates");
    assert.equal(byName?.detail, runsDesk ? OWNER : "", "by name it is found, with the email only for them");
    assert.equal((await contactRows(user, { search: SENDER, limit: 50 })).length, 1, "a sender is found by email");
  }
});

test("a Member's search for the owner's email answers like a search for a made-up one", async () => {
  const w = await desk();
  const { searchDesk } = await import("../src/lib/search");
  const { contactRows } = await import("../src/lib/contacts-list");
  for (const who of [w.member, w.plainAdmin]) {
    const user = await userOf(who);
    // A page repeats the words searched for, and may carry the time: both are taken out before comparing.
    const plain = (text: string, address: string) => text.replaceAll(address, "WORDS").replaceAll(encodeURIComponent(address), "WORDS").replace(/\d{13}/g, "TIME");
    const answers = async (address: string) => ({
      top: await searchDesk(user, address),
      contacts: await contactRows(user, { search: address, limit: 50 }),
      queue: plain(await pages.queue(who, { q: address }), address),
      review: plain(await pages.review(who, { q: address }), address),
    });
    for (const [real, madeUp] of [[OWNER, "oscar@example.test"], [EARLIER, "oscar-earlier@example.test"], ["olive@exam", "oscar@exam"]])
      assert.deepEqual(await answers(real), await answers(madeUp), `${user.role}: ${real}`);
  }
});

test("the app's Contacts and search routes give a Member the desk's own entry with an empty email", async () => {
  const w = await desk();
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const list = await import("../src/app/api/v1/contacts/route");
  const one = await import("../src/app/api/v1/contacts/[id]/route");
  const search = await import("../src/app/api/v1/search/route");
  const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), IP, fn, { dropAfter: true })).answer as Response;
  for (const who of [w.owner, w.admin, w.member, w.plainAdmin]) {
    const runsDesk = who === w.owner || who === w.admin;
    const { accessToken } = await issueAppSession(who.id, "test");
    const req = (route: string, body?: unknown) =>
      new Request(`http://localhost${route}`, {
        method: body ? "POST" : "GET",
        headers: { authorization: `Bearer ${accessToken}`, "x-floortest-desk": String(w.owner.id), "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
    const { hash } = await (await run(async () => terms.GET(req("/api/v1/terms")))).json();
    await run(async () => terms.POST(req("/api/v1/terms", { tick: true, hash })));
    const { people } = (await (await run(async () => list.GET(req("/api/v1/contacts")))).json()) as { people: { name: string; email: string }[] };
    assert.deepEqual(Object.fromEntries(people.map((p) => [p.name, p.email])), {
      "Monday Crates": runsDesk ? EARLIER : "", "Friday Crates": runsDesk ? OWNER : "", "Sam Sender": SENDER,
    });
    const found = (await (await run(async () => list.POST(req("/api/v1/contacts", { q: OWNER })))).json()) as { people: unknown[] };
    assert.equal(found.people.length, runsDesk ? 1 : 0);
    const inSearch = async (words: string) => {
      const { results } = await (await run(async () => search.GET(req(`/api/v1/search?q=${encodeURIComponent(words)}`)))).json();
      return (results as { kind: string; title: string; detail: string }[]).filter((r) => r.kind === "contact" && r.title === "Friday Crates").map((r) => r.detail);
    };
    assert.deepEqual(await inSearch("Friday Crates"), [runsDesk ? OWNER : ""]);
    assert.deepEqual(await inSearch("olive@exam"), runsDesk ? [OWNER] : []);
    for (const [i, address] of [EARLIER, OWNER].entries()) {
      const id = String(w.own[i].sender);
      const page = await (await run(async () => one.GET(req(`/api/v1/contacts/${id}`), { params: Promise.resolve({ id }) } as never))).json();
      assert.equal(page.contact.email, runsDesk ? address : "");
    }
  }
});

test("the Account page shows the email to the owner only", async () => {
  const w = await desk();
  const { default: Account } = await import("../src/app/dashboard/account/page");
  for (const who of [w.owner, w.admin, w.member]) {
    const text = JSON.stringify(await answerOf(who, () => Account()));
    assert.equal(text.includes(OWNER), who === w.owner);
  }
});

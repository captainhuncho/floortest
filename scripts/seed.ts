// FloorTest demo data: a receiver with two callouts, a handful of senders and synthetic WAV loops.
// Usage: npm run seed   (wipes the local ./data folder first; local development only)
// Demo login: demo@floortest.test / floortest-demo
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDir, getDb } from "../src/lib/db/client";
import { sealSecret } from "../src/lib/totp";
import { OPS_BLOCKED, OPS_CLAIMED, OPS_EMAIL, OPS_FEEDBACK_MESSAGE, OPS_INBOX_MESSAGE, OPS_TOTP_SECRET } from "../e2e/ops-account";
import { LINKS } from "../e2e/link-pages-data";
import { hashToken } from "../src/lib/token-hash";
import { sealWith } from "../src/lib/receipt-seal";

if (process.env.DATABASE_URL || process.env.S3_BUCKET || process.env.NODE_ENV === "production") {
  console.error("Refusing to seed: this script is for local development only (DATABASE_URL, S3_BUCKET or NODE_ENV=production is set).");
  process.exit(1);
}

const DATA_DIR = dataDir();
const STORAGE = path.join(DATA_DIR, "storage");
fs.rmSync(DATA_DIR, { recursive: true, force: true });
fs.mkdirSync(STORAGE, { recursive: true });
const putFile = (key: string, data: Uint8Array) => {
  const p = path.join(STORAGE, key);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
};

const DAY = 86_400_000;
const now = Date.now();

function hash(pw: string) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString("hex")}:${crypto.scryptSync(pw, salt, 64).toString("hex")}`;
}

/** A 32-second 4/4 loop: kick, off-beat hat and a bassline, so BPM detection has something real to lock onto. */
function makeLoop(bpm: number, rootHz: number, seed: number) {
  const rate = 22050, secs = 32, n = rate * secs;
  const x = new Float32Array(n);
  const beat = (60 / bpm) * rate;
  let r = seed;
  const rand = () => ((r = (r * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const inBeat = i % beat;
    const t = inBeat / rate;
    const kick = Math.sin(2 * Math.PI * (50 + 120 * Math.exp(-t * 30)) * t) * Math.exp(-t * 9) * 0.9;
    const off = (i + beat / 2) % beat / rate;
    const hat = rand() * Math.exp(-off * 60) * 0.25;
    const bar = Math.floor(i / (beat * 4)) % 4;
    const note = rootHz * [1, 1, 1.189, 0.891][bar];
    const bass = Math.sin(2 * Math.PI * note * (i / rate)) * 0.3 * (1 - Math.exp(-t * 40)) * Math.exp(-t * 2);
    const swell = 0.6 + 0.4 * Math.sin((i / n) * Math.PI);
    x[i] = Math.max(-1, Math.min(1, (kick + hat + bass) * swell));
  }
  return { x, rate };
}

function wav({ x, rate }: { x: Float32Array; rate: number }) {
  const buf = Buffer.alloc(44 + x.length * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + x.length * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) buf.writeInt16LE(Math.round(x[i] * 32767), 44 + i * 2);
  return buf;
}

function peaks(x: Float32Array, count = 180) {
  const size = Math.floor(x.length / count);
  const out = [];
  for (let p = 0; p < count; p++) {
    let m = 0;
    for (let i = p * size; i < (p + 1) * size; i++) m = Math.max(m, Math.abs(x[i]));
    out.push(m);
  }
  const max = Math.max(...out);
  return out.map((v) => Math.round((v / max) * 100) / 100);
}


async function main() {
  const db = await getDb();
  const id = async (sql: string, ...args: unknown[]) => (await db.get<{ id: number }>(sql + " RETURNING id", ...args))!.id;

  const uid = await id(
    // Confirmed email: two-factor and passkeys need one. The teams test has its own owner (SEED_TEAMS below).
    "INSERT INTO users (email, password_hash, name, handle, plan, role_line, tz, email_verified_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
    "demo@floortest.test",
    hash("floortest-demo"),
    "Maxwell Adjavon",
    "maxwell",
    "free",
    "DJ / Performer",
    "Africa/Accra",
    now - 40 * DAY,
    now - 40 * DAY,
  );
  const col = (name: string, ago: number) => id("INSERT INTO collections (user_id, name, created_at) VALUES (?,?,?)", uid, name, now - ago * DAY);
  const afterlife = await col("Afterlife callout", 30);
  const villagers = await col("Villagers callout", 3);
  // The current callout closes in two weeks; the old one closed last week.
  await db.run(
    "UPDATE collections SET closes_at = ?, genres = ?, bpm_min = ?, bpm_max = ?, brief_note = ? WHERE id = ?",
    now + 14 * DAY,
    JSON.stringify(["Afro House", "Amapiano", "Deep House", "Tech House", "Melodic Techno"]),
    118,
    130,
    "Percussive, warm and built for late-night rooms",
    villagers,
  );
  await db.run("UPDATE collections SET closes_at = ? WHERE id = ?", now - 7 * DAY, afterlife);
  // Cover photo for the Stage public page.
  const coverKey = `covers/${uid}-demo.jpg`;
  putFile(coverKey, fs.readFileSync(new URL("./assets/demo-cover.jpg", import.meta.url)));
  await db.run("UPDATE users SET cover_key = ?, active_collection_id = ? WHERE id = ?", coverKey, villagers, uid);
  // End-to-end tests only (SEED_SHARING=1, set by playwright.config.ts): sharing switched on and the current callout
  // open to sharing, so collection share links can be tested. The live site's switch is separate and stays off.
  if (process.env.SEED_SHARING === "1") {
    await db.run("INSERT INTO switches (key, on_, updated_at) VALUES ('sharing', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now);
    await db.run("UPDATE collections SET allow_sharing = 1 WHERE id = ?", villagers);
    // Two listeners with confirmed emails (test-only accounts): one the owner adds, one who has to ask; and a confirmed
    // sender, since a new account can't send until its email is confirmed; and a confirmed account of its own for the
    // passkey tests and one for the two-factor test (a passkey or two-factor needs a confirmed email). Six confirmed
    // notices@ is e2e/notices.spec.ts's own receiver, so its sign-ins never share demo@ with ten other specs (15 Nov).
    // senders for e2e/scanner-wake.spec.ts, one per repeat, so its sends never meet the five-a-day limit per sender or
    // use up sender@'s (1 Nov). Five more strangers for e2e/sharing.spec.ts, one per repeat, so asking for access never
    // meets the two-a-day limit per email (1 Nov: the third repeat was refused "Too many requests").
    const scanners = Array.from({ length: 6 }, (_, i) => [`scan${i + 1}@floortest.test`, `Scan Tester ${i + 1}`, `scantest${i + 1}`]);
    const strangers = Array.from({ length: 5 }, (_, i) => [`stranger${i + 2}@floortest.test`, `Sam Stranger ${i + 2}`, `samx${i + 2}`]);
    for (const [email, name, handle] of [["listener@floortest.test", "Lena Listener", "lena"], ["stranger@floortest.test", "Sam Stranger", "samx"], ["sender@floortest.test", "Eddie Tester", "eddie"], ["keys@floortest.test", "Kit Keys", "kitkeys"], ["tfa@floortest.test", "Tess Twostep", "tesstfa"], ["notices@floortest.test", "Nia Notices", "nianotices"], ["label-sender@floortest.test", "Lou Sender", "lousender"], ...scanners, ...strangers])
      await db.run(
        "INSERT INTO users (email, password_hash, name, handle, plan, tz, email_verified_at, created_at) VALUES (?,?,?,?,?,?,?,?)",
        email,
        hash("floortest-demo"),
        name,
        handle,
        "free",
        "Europe/London",
        now,
        now - DAY,
      );
    // A label desk for e2e/label-send.spec.ts (send rules, owner 15 Nov): its senders pick Evaluation only or OK to
    // play, and Lou Sender (above) sends to it. Played out is switched on so the pick page can hold a track back.
    await db.run(
      "INSERT INTO users (email, password_hash, name, handle, plan, tz, email_verified_at, created_at, kind, tools) VALUES (?,?,?,?,?,?,?,?,?,?)",
      "label@floortest.test",
      hash("floortest-demo"),
      "Luna Label",
      "lunalabel",
      "free",
      "Europe/London",
      now,
      now - DAY,
      "label",
      JSON.stringify({ played_out: true }),
    );
  }

  const senders: Record<string, number> = {};
  const VERIFIED = new Set(["ama@example.com", "a&r@nightshift.example"]);
  const sender = async (name: string, email: string, ago: number) =>
    (senders[email] ??= await id(
      "INSERT INTO senders (user_id, email, name, created_at, verified_at) VALUES (?,?,?,?,?)",
      uid,
      email,
      name,
      now - ago * DAY,
      VERIFIED.has(email) ? now - ago * DAY + 3_600_000 : null,
    ));
  const ev = (sid: number, tid: number | null, type: string, at: number, detail = "") =>
    db.run("INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) VALUES (?,?,?,?,?,?)", uid, sid, tid, type, detail, at);

  type Seed = { s: [string, string]; title: string; genre: string; artist: string; bpm: number; hz: number; c: number; ago: number; played?: number; dl?: number; keep?: number; pass?: number; rel?: string; msg: string };
  const tracks: Seed[] = [
  { s: ["Ama Mensah", "ama@example.com"], title: "Harmattan", genre: "Afro House", artist: "Ama Mensah", bpm: 122, hz: 55, c: afterlife, ago: 28, played: 27, dl: 27, keep: 1, rel: "unsigned", msg: "Built this around a highlife guitar sample. Extended mix available if it works for you." },
  { s: ["Kojo Tetteh", "kojo@example.com"], title: "Lagoon Drive", genre: "Deep House", artist: "Kojo Tetteh", bpm: 124, hz: 49, c: afterlife, ago: 21, played: 20, pass: 1, msg: "" },
  { s: ["Ama Mensah", "ama@example.com"], title: "Coastline (Dub)", genre: "Afro House", artist: "Ama Mensah", bpm: 120, hz: 58, c: afterlife, ago: 12, played: 11, keep: 1, rel: "unsigned", msg: "Dub version of the one you liked." },
  { s: ["Nightshift Records", "a&r@nightshift.example"], title: "Low Orbit", genre: "Melodic Techno", artist: "Selah", bpm: 126, hz: 46, c: villagers, ago: 2, rel: "signed", msg: "Label promo, out on Nightshift in November. Exclusive to you until the 15th." },
  { s: ["Tobi Adeyemi", "tobi@example.com"], title: "Afro Circuit", genre: "Afro House", artist: "Tobi Adeyemi", bpm: 118, hz: 52, c: villagers, ago: 1, msg: "First time sending, big fan of the Sunday sets." },
  { s: ["Kojo Tetteh", "kojo@example.com"], title: "Night Market", genre: "Tech House", artist: "Kojo Tetteh", bpm: 128, hz: 44, c: villagers, ago: 0.2, msg: "" },
];

  let harmattan = 0;
  let lowOrbit = 0;
  for (const [i, t] of tracks.entries()) {
    const sid = await sender(t.s[0], t.s[1], t.ago);
    const audio = makeLoop(t.bpm, t.hz, 1234 + i * 77);
    const key = `audio/${uid}/${crypto.randomUUID()}.wav`;
    const data = wav(audio);
    putFile(key, data);
    const created = now - t.ago * DAY;
    const decidedAt = t.keep || t.pass ? now - (t.played ?? t.ago) * DAY + 120_000 : null;
    const tid = await id(
      `INSERT INTO tracks (user_id, collection_id, sender_id, token, title, artist, message, release_status, genre, file_key, original_name, mime, size, duration, bpm, peaks, played_at, downloaded_at, decision, decided_at, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      uid, t.c, sid, crypto.randomBytes(12).toString("base64url"), t.title, t.artist, t.msg, t.rel ?? "", t.genre, key, `${t.title}.wav`, "audio/wav",
      data.length, 32, t.bpm, JSON.stringify(peaks(audio.x)), t.played ? now - t.played * DAY : null, t.dl ? now - t.dl * DAY : null,
      t.keep ? "kept" : t.pass ? "passed" : null, decidedAt, created,
    );
    if (t.title === "Harmattan") harmattan = tid;
    if (t.title === "Low Orbit") lowOrbit = tid;
    await ev(sid, tid, "submitted", created, t.c === afterlife ? "into Afterlife callout" : "into Villagers callout");
    if (t.played) await ev(sid, tid, "played", now - t.played * DAY);
    if (t.dl) await ev(sid, tid, "downloaded", now - t.dl * DAY + 60_000);
    if (t.keep) await ev(sid, tid, "kept", decidedAt!);
    if (t.pass) await ev(sid, tid, "passed", decidedAt!);
  }
  // Account-team tests (SEED_TEAMS=1, test runs only): teams switched on, and a desk of its own for e2e/teams.spec.ts:
  // Tia's, with two add-on seats, a callout, three tracks waiting and the test listener Lena already on its team as a
  // member (invite emails can't be read in a test run). Its own account because the spec turns two-step sign-in on for
  // the owner, and the demo account has to stay as the other specs expect it whatever order they run in (1 Nov).
  // Members' replies need approval there, so e2e/two-account-actions.spec.ts can have a real one waiting.
  if (process.env.SEED_TEAMS === "1") {
    await db.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now);
    // One real stem on the demo desk's Low Orbit, so e2e/two-account-actions.spec.ts can ask for it under another of
    // the desk's own tracks (Safety's group 4: a stem id is only good with its own track).
    const stem = wav(makeLoop(126, 46, 777));
    const stemKey = `stems/${uid}/${crypto.randomUUID()}.wav`;
    putFile(stemKey, stem);
    await db.run("INSERT INTO stems (track_id, file_key, name, mime, size, created_at) VALUES (?,?,?,?,?,?)", lowOrbit, stemKey, "Low Orbit (Drums).wav", "audio/wav", stem.length, now);
    await db.run("INSERT INTO feature_switches (feature, plans, users, updated_at) VALUES ('stems', '[]', ?, ?) ON CONFLICT (feature) DO UPDATE SET users = (feature_switches.users::jsonb || excluded.users::jsonb)::text", JSON.stringify([uid]), now);
    const team = await id(
      "INSERT INTO users (email, password_hash, name, handle, plan, role_line, tz, email_verified_at, created_at, extra_seats, reply_approval) VALUES (?,?,?,?,?,?,?,?,?,?,1)",
      "teams@floortest.test",
      hash("floortest-demo"),
      "Tia Teams",
      "tiateams",
      "free",
      "DJ / Selector",
      "Europe/London",
      now - 20 * DAY,
      now - 20 * DAY,
      2,
    );
    const callout = await id("INSERT INTO collections (user_id, name, created_at) VALUES (?,?,?)", team, "Team callout", now - 5 * DAY);
    await db.run("UPDATE users SET active_collection_id = ? WHERE id = ?", callout, team);
    const waiting: [string, string, string, number][] = [
      ["Femi Ade", "femi@example.com", "Harbour Lights", 122],
      ["Zola Nkosi", "zola@example.com", "Sundown Theory", 124],
      ["Kwame Asare", "kwame@example.com", "Red Earth", 120],
    ];
    for (const [i, [name, email, title, bpm]] of waiting.entries()) {
      const sid = await id("INSERT INTO senders (user_id, email, name, created_at) VALUES (?,?,?,?)", team, email, name, now - (4 - i) * DAY);
      const audio = makeLoop(bpm, 50 + i * 4, 4321 + i * 91);
      const key = `audio/${team}/${crypto.randomUUID()}.wav`;
      const data = wav(audio);
      putFile(key, data);
      const created = now - (3 - i) * DAY;
      const tid = await id(
        `INSERT INTO tracks (user_id, collection_id, sender_id, token, title, artist, message, release_status, genre, file_key, original_name, mime, size, duration, bpm, peaks, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        team, callout, sid, crypto.randomBytes(12).toString("base64url"), title, name, "", "unsigned", "Afro House", key, `${title}.wav`, "audio/wav",
        data.length, 32, bpm, JSON.stringify(peaks(audio.x)), created,
      );
      await db.run("INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) VALUES (?,?,?,?,?,?)", team, sid, tid, "submitted", "into Team callout", created);
    }
    const lena = await db.get<{ id: number }>("SELECT id FROM users WHERE email = 'listener@floortest.test'");
    if (lena) await db.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", team, lena.id, now);
  }
  // Sign-up tests (SEED_OPEN_SIGNUP=1, test runs only): fresh accounts without a personal invite each.
  if (process.env.SEED_OPEN_SIGNUP === "1") await db.run("INSERT INTO switches (key, on_, updated_at) VALUES ('open_signup', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now);
  // Send page tests (SEED_SEND_MUSIC=1, test runs only): the Send page is off in the beta but its tests stay, for when it's back.
  if (process.env.SEED_SEND_MUSIC === "1") await db.run("INSERT INTO switches (key, on_, updated_at) VALUES ('send_music', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now);
  // Ops tests (SEED_OPS=1, test runs only): an ops account with two-step sign-in already on (ops sign-in asks for a
  // code every time; the secret is e2e/ops-account.ts's test value, sealed with the test copy's APP_SECRET) and one
  // Inbox message for it to handle. It is the super admin only because playwright.config.ts names it in ADMIN_EMAILS.
  if (process.env.SEED_OPS === "1") {
    const opsId = await id(
      "INSERT INTO users (email, password_hash, name, handle, plan, tz, email_verified_at, totp_secret, totp_enabled_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      OPS_EMAIL,
      hash("floortest-demo"),
      "Olu Ops",
      "oluops",
      "free",
      "Europe/London",
      now,
      sealSecret(OPS_TOTP_SECRET, process.env.APP_SECRET ?? ""),
      now,
      now - DAY,
    );
    await db.run("INSERT INTO contact_messages (name, email, topic, message, created_at) VALUES (?,?,?,?,?)", "Ina Inbox", "ina@example.com", "Something else", OPS_INBOX_MESSAGE, now - 3_600_000);
    // Waiting on me across areas for the new Overview (e2e/ops-overview.spec.ts): a takedown past its two days (the
    // oldest), an incident due within the hour and a plan request, besides the Inbox message above.
    await db.run("INSERT INTO takedowns (track_label, claimant, claimant_email, created_at) VALUES (?,?,?,?)", "Paper Moons – Night Bus", "Atlas Publishing", "legal@atlas.example", now - 2 * DAY - 3_600_000);
    await db.run("INSERT INTO incidents (kind, message, created_at) VALUES (?,?,?)", "cron_failed", "Uploads slow for EU senders", now - 1_800_000);
    await db.run("INSERT INTO plan_requests (user_id, plan, kind, created_at) VALUES (?,?,?,?)", opsId, "team", "upgrade", now - 5 * 3_600_000);
    // And one beta feedback item for the Feedback status switch (e2e/ops-kit.spec.ts).
    await db.run("INSERT INTO contact_messages (name, email, topic, message, page, created_at) VALUES (?,?,?,?,?,?)", "Fay Feedback", "fay@example.com", "Feedback · Idea", OPS_FEEDBACK_MESSAGE, "/dashboard", now - 7_200_000);
    // And two tracks with a signal for Moderation's queue (e2e/ops-moderation.spec.ts), on the ops account's own desk so
    // the demo desk the other specs count stays as it is: one with an open takedown claim (staff may play it), one from
    // a sender its receiver blocked (staff may not).
    const ops = (await db.get<{ id: number }>("SELECT id FROM users WHERE email = ?", OPS_EMAIL))!.id;
    for (const [i, m] of [OPS_CLAIMED, OPS_BLOCKED].entries()) {
      const sid = await id("INSERT INTO senders (user_id, email, name, created_at, blocked_at) VALUES (?,?,?,?,?)", ops, m.email, m.sender, now - 2 * DAY, m === OPS_BLOCKED ? now - 3_600_000 : null);
      const audio = makeLoop(122, 50 + i * 5, 777 + i * 13);
      const key = `audio/${ops}/${crypto.randomUUID()}.wav`;
      const data = wav(audio);
      putFile(key, data);
      const tid = await id(
        `INSERT INTO tracks (user_id, sender_id, token, title, artist, message, file_key, original_name, mime, size, duration, bpm, peaks, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ops, sid, crypto.randomBytes(12).toString("base64url"), m.title, m.artist, "", key, `${m.title}.wav`, "audio/wav", data.length, 32, 122, JSON.stringify(peaks(audio.x)), now - DAY - i * 60_000,
      );
      await db.run("INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) VALUES (?,?,?,?,?,?)", ops, sid, tid, "submitted", "", now - DAY - i * 60_000);
      if (m === OPS_CLAIMED)
        await db.run("INSERT INTO takedowns (track_id, track_label, claimant, claimant_email, basis, created_at) VALUES (?,?,?,?,?,?)", tid, `${m.artist} – ${m.title}`, "Atlas Publishing", "claims@atlas.example", "Uses our sample", now - 2 * 3_600_000);
    }
  }
  // Private link page tests (SEED_LINK_PAGES=1, test runs only; e2e/link-pages.spec.ts): a desk of its own with one
  // shared track whose receipt, sender history link, team invite and two email links are known, so the spec can open
  // each page with only its link and check the address never shows in full. Its own desk so the demo desk's counts stay.
  if (process.env.SEED_LINK_PAGES === "1") {
    const user = (email: string, name: string, handle: string, verified: boolean, extra = {} as Record<string, unknown>) =>
      id(
        `INSERT INTO users (email, password_hash, name, handle, plan, tz, email_verified_at, created_at${Object.keys(extra).map((k) => `, ${k}`).join("")}) VALUES (?,?,?,?,?,?,?,?${Object.keys(extra).map(() => ",?").join("")})`,
        email, hash("floortest-demo"), name, handle, "free", "Europe/London", verified ? now - DAY : null, now - 2 * DAY, ...Object.values(extra),
      );
    const desk = await user(LINKS.desk.email, LINKS.desk.name, LINKS.desk.handle, true, { extra_seats: 1 });
    await user(LINKS.invitee.email, "Ivy Invitee", "ivyinvitee", true);
    await user(LINKS.unverified.email, "Uma Unconfirmed", "umaunconf", false, { email_verify_token: hashToken(LINKS.verifyToken), email_verify_sent_at: now });
    await user(LINKS.changer.email, "Cal Changer", "calchanger", true, { pending_email: LINKS.changer.next, pending_email_token: hashToken(LINKS.confirmToken), pending_email_at: now - 3_600_000 });
    const resetter = await user(LINKS.resetter.email, "Remy Resetter", "remyreset", true);
    await db.run("INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)", hashToken(LINKS.resetToken), resetter, now + DAY, now);
    await user(LINKS.pwForgot.email, "Fern Forgot", "fernforgot", true);
    await user(LINKS.pwChange.email, "Pat Change", "patchange", true);
    const callout = await id("INSERT INTO collections (user_id, name, allow_sharing, created_at) VALUES (?,?,1,?)", desk, "Links callout", now - 4 * DAY);
    await db.run("UPDATE users SET active_collection_id = ? WHERE id = ?", callout, desk);
    const sid = await id("INSERT INTO senders (user_id, email, name, created_at) VALUES (?,?,?,?)", desk, LINKS.sender.email, LINKS.sender.artist, now - 2 * DAY);
    const audio = makeLoop(123, 51, 9090);
    const key = `audio/${desk}/${crypto.randomUUID()}.wav`;
    const data = wav(audio);
    putFile(key, data);
    const tid = await id(
      `INSERT INTO tracks (user_id, collection_id, sender_id, token, title, artist, message, file_key, original_name, mime, size, duration, bpm, peaks, share_ok, share_terms, played_at, played_out_at, played_out_note, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'e2e',?,?,?,?)`,
      desk, callout, sid, LINKS.receiptToken, LINKS.sender.title, LINKS.sender.artist, "", key, `${LINKS.sender.title}.wav`, "audio/wav", data.length, 32, 123, JSON.stringify(peaks(audio.x)),
      now - 20 * 3_600_000, now - 3_600_000, LINKS.playedOutNote, now - DAY,
    );
    const otherKey = `audio/${desk}/${crypto.randomUUID()}.wav`;
    putFile(otherKey, data);
    const other = await id("INSERT INTO senders (user_id, email, name, created_at) VALUES (?,?,?,?)", desk, LINKS.other.email, "Otto Other", now - 2 * DAY);
    await id(
      // Shared under the callout's terms and not played out, so its receipt is still open (stop sharing works there).
      `INSERT INTO tracks (user_id, collection_id, sender_id, token, title, artist, message, file_key, original_name, mime, size, duration, bpm, peaks, share_ok, share_terms, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'e2e',?)`,
      desk, callout, other, LINKS.otherReceiptToken, LINKS.other.title, "Otto Other", "", otherKey, `${LINKS.other.title}.wav`, "audio/wav", data.length, 32, 123, JSON.stringify(peaks(audio.x)), now - DAY,
    );
    await db.run("INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) VALUES (?,?,?,?,?,?)", desk, sid, tid, "submitted", "into Links callout", now - DAY);
    // The same sender's track from 200 days ago, its stems sent: past day 180, so its receipt has closed.
    await id(
      `INSERT INTO tracks (user_id, collection_id, sender_id, token, title, artist, message, original_name, mime, size, duration, bpm, played_at, stems_requested_at, stems_sent, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      desk, callout, sid, LINKS.closedReceiptToken, "An Older Groove", LINKS.sender.artist, "", "older.wav", "audio/wav", data.length, 32, 123, now - 199 * DAY, now - 199 * DAY, JSON.stringify(["Drums.wav"]), now - 200 * DAY,
    );
    // A stem the sender started for it while the receipt was still open, its file in storage, waiting to be completed.
    const older = (await db.get<{ id: number }>("SELECT id FROM tracks WHERE token = ?", LINKS.closedReceiptToken))!.id;
    const stemKey = `stems/${desk}/${older}/${crypto.randomUUID()}.wav`;
    putFile(stemKey, data);
    await db.run(
      "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,?,?,?,?,?)",
      LINKS.closedStemUpload, desk, stemKey, ".wav", data.length, JSON.stringify({ kind: "stem", trackId: older, name: "Bass.wav" }), "", now,
    );
    await db.run(
      "INSERT INTO feature_switches (feature, plans, users, updated_at) VALUES ('stems', '[]', ?, ?) ON CONFLICT (feature) DO UPDATE SET users = (feature_switches.users::jsonb || excluded.users::jsonb)::text",
      JSON.stringify([desk]), now,
    );
    await db.run("INSERT INTO sender_links (id_hash, email, created_at, expires_at) VALUES (?,?,?,?)", hashToken(LINKS.sentToken), LINKS.sender.email, now, now + DAY);
    await db.run(
      "INSERT INTO account_invites (account_id, email, role, token_hash, invited_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?)",
      desk, LINKS.invitee.email, "member", crypto.createHash("sha256").update(LINKS.inviteSecret, "utf8").digest("hex"), desk, now, now + 7 * DAY,
    );
  }
  // Sharing tests: the Villagers tracks were sent while the callout allowed sharing.
  if (process.env.SEED_SHARING === "1") await db.run("UPDATE tracks SET share_ok = 1, share_terms = ? WHERE collection_id = ?", "e2e", villagers);
  const ama = senders["ama@example.com"];
  await ev(ama, null, "note", now - 26 * DAY, "Consistently strong. Ask about a live set for the Accra date.");
  await db.run("UPDATE tracks SET replied_at = ? WHERE id = ?", now - 27 * DAY + 600_000, harmattan);
  await ev(ama, harmattan, "reply", now - 27 * DAY + 600_000, "This is great. Send the extended mix when you can, I want it for the closing hour.");
  // Receipt tokens stored as the site stores them (migration 0127): a hash to find the receipt and a sealed copy to
  // rebuild its link, never the plain token. The seed knows the tokens (e2e/link-pages-data.ts), so it seals them here.
  // Without an APP_SECRET (a quick local seed) it keeps the plain token beside its hash, which links still use.
  const secret = process.env.APP_SECRET;
  for (const r of await db.all<{ id: number; token: string }>("SELECT id, token FROM tracks WHERE token IS NOT NULL")) {
    if (secret) await db.run("UPDATE tracks SET token_hash = ?, token_sealed = ?, token = NULL WHERE id = ?", hashToken(r.token), sealWith(r.token, r.id, secret), r.id);
    else await db.run("UPDATE tracks SET token_hash = ? WHERE id = ?", hashToken(r.token), r.id);
  }
  // Test runs only (SEED_TOUR_SEEN=1, set by playwright.config.ts): the seeded accounts have already seen the first-visit
  // tour, so its pop-up doesn't sit over the screens other tests click. Accounts a test signs up still get it
  // (e2e/fixtures.ts signUp checks it opens, e2e/tour.spec.ts walks it).
  if (process.env.SEED_TOUR_SEEN === "1") await db.run("UPDATE users SET tour_seen_at = ? WHERE tour_seen_at IS NULL", now);
  // Test runs only (SEED_FEEDBACK_ASKED=1, set by playwright.config.ts): the seeded accounts have already had the one-time
  // feedback ask (lib/feedback-ask), so its card and its Type radios don't turn up mid-suite after the 5th decision and
  // trip tests that count roles on the page. The ask's rules are tests/feedback-ask.test.ts.
  if (process.env.SEED_FEEDBACK_ASKED === "1") await db.run("UPDATE users SET feedback_asked_at = ? WHERE feedback_asked_at IS NULL", now);
  await db.close();
  console.log(`Seeded ${tracks.length} tracks into ${DATA_DIR}\nLogin: demo@floortest.test / floortest-demo  ·  Receiver link: /maxwell`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

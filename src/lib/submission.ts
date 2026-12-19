import "server-only";
import { asNumber, cleanLines, cleanText } from "./clean-text";
import { LINK_FIELD_CHARS, senderProfiles } from "@/lib/socials";
import type { User } from "@/lib/db";
import type { SubmissionMeta } from "@/lib/intake";
import { folderLimit } from "@/lib/plan-store";
import { cleanGenre, MIX_STATUS, AI_USE, RELEASE_STATUS, MAX_BATCH_TRACKS, MAX_RELEASE_TRACKS } from "@/lib/plans";
import { normalEmail } from "./email-normal";
import { receiverAsksPlayChoice } from "./account-types";

type Problem = { error: string; status: number };

/** Letters from other scripts, digits and symbols that look like the Latin letters in the label below. */
const LOOK_ALIKES: Record<string, string> = {
  "а": "a", "с": "c", "е": "e", "һ": "h", "і": "i", "ј": "j", "о": "o", "р": "p", "ѕ": "s", "т": "t", "у": "y", "х": "x",
  "ο": "o", "ρ": "p", "υ": "u", "ε": "e", "τ": "t", "ʏ": "y", "ꜱ": "s", "ᴘ": "p", "ᴏ": "o", "ʀ": "r",
  "ꜰ": "f", "ᴍ": "m", "ᴜ": "u", "ᴊ": "j", "ᴇ": "e", "ᴄ": "c", "ᴛ": "t", "ƒ": "f", "ø": "o", "м": "m", "г": "r", "ս": "u",
  "0": "o", "1": "i", "3": "e", "5": "s", "7": "t",
  "$": "s", "+": "t", "(": "c", "<": "c", "|": "l", "!": "i", "@": "a",
};

const RESERVED = "fromyourprojects";
/** Bidi controls (embeddings, overrides, isolates, marks): a name can't reorder how its own letters are drawn. */
const BIDI_CONTROLS = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/gu;
/** Of the label's 16 letters, at least this many must be plain a–z for a match; the rest may be any other letter. */
const RESERVED_EXACT = 10;

/**
 * The desk's own copies of Projects tracks show "From your projects" as the sender (board #406), so no sender may use
 * a name that reads as it, anywhere in the name. Compared as letters only: compatibility forms folded, accents and
 * invisible characters dropped, known look-alikes, digits and symbols mapped, other symbols tried both as separators
 * and as a letter's place, "rn" read as "m", case and spacing ignored. Any
 * other letter outside a–z (another alphabet, small capitals, ø) counts as a possible look-alike instead of being
 * dropped, so an unknown character can't break the match; a name needs most of the label in plain letters to match,
 * so names written wholly in another alphabet still pass.
 */
export function isReservedSenderName(name: string): boolean {
  const folded = name
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    // Accents, invisible formatting and characters that draw nothing (Hangul fillers, the Braille blank) go first.
    .replace(/[\p{M}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800\u3164\u115f\u1160\uffa0]/gu, "")
    .replace(/./gu, (c) => LOOK_ALIKES[c] ?? c);
  // A symbol may separate words ("From-your-projects") or stand in for a letter ("proje#ts"): try it both ways.
  const asSeparators = folded.replace(/[^\p{L}]/gu, "");
  const asLetters = folded.replace(/[\p{Z}\s]/gu, "").replace(/[^\p{L}]/gu, "?");
  return [asSeparators, asLetters].some((s) => readsAsReserved(s.replace(/rn/g, "m").replace(/[^a-z?]/gu, "?")));
}

/**
 * Whether any 16-letter stretch matches the label: letter for letter with at least RESERVED_EXACT plain matches, or
 * with all but one letter matching and that one a different plain letter ("proiects", "yovr").
 */
function readsAsReserved(letters: string): boolean {
  for (let i = 0; i + RESERVED.length <= letters.length; i++) {
    let exact = 0;
    let wrong = 0;
    let slots = 0;
    for (let j = 0; j < RESERVED.length; j++) {
      const c = letters[i + j];
      if (c === RESERVED[j]) exact++;
      else if (c === "?") slots++;
      else wrong++;
    }
    if (wrong === 0 && exact >= RESERVED_EXACT) return true;
    if (wrong === 1 && slots === 0) return true;
  }
  return false;
}

/**
 * Reads and checks a send (step 1 of a submission) the same way for the website and the app.
 * `account` is the signed-in sender, or null for someone sending from the public link (name and email from the form).
 * Returns the upload's details, or the message to show.
 */
export async function readSubmission(
  body: Record<string, unknown>,
  receiver: User,
  account: User | null,
): Promise<Problem | { meta: SubmissionMeta; size: number }> {
  const bad = (error: string, status = 400): Problem => ({ error, status });
  // Every typed field goes through the shared cleaner (clean text fields on save); the message keeps its line breaks.
  const str = (k: string, max: number) => cleanText(body[k], max);
  const pick = (k: string, allowed: object) => (Object.hasOwn(allowed, str(k, 20)) ? str(k, 20) : "");
  // Release: an EP or album sent as a folder. Only the first track passes the bot check; later ones can only join a
  // release that same sender already started.
  const rel = body.release && typeof body.release === "object" ? (body.release as Record<string, unknown>) : null;
  const release = rel && typeof rel.id === "string" && /^[A-Za-z0-9_-]{16,40}$/.test(rel.id)
    ? {
        id: rel.id,
        title: cleanText(rel.title, 200),
        artist: cleanText(rel.artist, 200),
        kind: (rel.kind === "album" ? "album" : "ep") as "ep" | "album",
      }
    : null;
  if (body.release && !release) return bad("This release can't be found any more. Start the send again.");
  // EPs and albums go only to receivers whose plan accepts folders (Pro and Team); the size cap is checked at upload.
  if (release && !(await folderLimit(receiver.plan))) return bad(`${receiver.name} can receive up to 3 tracks at a time. Send the tracks one by one.`, 403);
  // Up to 3 tracks sent together share a batch (one send, 250 MB between them).
  const batch = !release && typeof body.batch === "string" && /^[A-Za-z0-9_-]{16,40}$/.test(body.batch) ? body.batch : null;
  if (account && account.id === receiver.id) return bad("That's your own link. Share it with others to receive music.");
  // Sending as an account files the track under that email's sender history, so the account must have proved the email.
  if (account && !account.email_verified_at) return bad("Confirm your email before sending from your account. Check your inbox for the link.", 403);
  // Bidi controls never reach the stored name: "\u202eStcejorp ruoy morF" would draw as a label it isn't.
  const name = (account ? account.name : str("name", 100)).replace(BIDI_CONTROLS, "").trim();
  const email = account ? account.email.toLowerCase() : normalEmail(str("email", 200));
  const title = str("title", 200);
  const genre = cleanGenre(cleanText(body.genre, 200));
  const fileName = str("fileName", 255);
  const size = asNumber(body.size);

  if (!fileName) return bad("Choose a WAV or MP3 file.");
  if (!title) return bad("Add a track title.");
  if (!genre) return bad("Choose a genre.");
  if (!pick("mix_status", MIX_STATUS)) return bad("Choose a mix status.");
  if (!pick("release_status", RELEASE_STATUS)) return bad("Choose a release status.");
  if (!name) return bad("Add your name.");
  if (isReservedSenderName(name)) return bad("Please use your own name.");
  // Senders without an account give their Instagram and/or a streaming profile; account senders have none here.
  const profiles = account ? { links: [] } : senderProfiles(str("sender_instagram", LINK_FIELD_CHARS), str("sender_streaming", LINK_FIELD_CHARS));
  if ("error" in profiles) return bad(profiles.error);
  if (!str("artist", 200)) return bad("Add the artist.");
  if (!Object.hasOwn(AI_USE, str("ai_use", 20))) return bad("Say whether you used AI to make this track.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return bad("Enter a valid email so we can tell you what happens next.");
  const isrc = str("isrc", 12).toUpperCase().replace(/-/g, "");

  return {
    size,
    meta: {
      name,
      email,
      title,
      artist: str("artist", 200),
      message: cleanLines(body.message, 2000),
      releaseStatus: pick("release_status", RELEASE_STATUS),
      aiUse: pick("ai_use", AI_USE),
      senderLinks: JSON.stringify(profiles.links),
      mixStatus: pick("mix_status", MIX_STATUS),
      genre,
      originalName: fileName,
      // Send rules by receiver type (owner, 15 Nov): a Label or A&R desk gets the sender's choice, evaluation only unless
      // they chose "ok_to_play"; every other desk is DJ-style, so sending means it may be played. The old sets_ok field
      // is ignored.
      setsOk: receiverAsksPlayChoice(receiver.kind) ? body.play === "ok_to_play" : true,
      ...(release ? { release } : batch ? { batch } : {}),
      // How many tracks this send holds, so they go out in one receipt email (src/lib/send-receipts.ts).
      ...((release || batch) && Number.isInteger(body.send_size) && Number(body.send_size) >= 2
        ? { sendSize: Math.min(Number(body.send_size), release ? MAX_RELEASE_TRACKS : MAX_BATCH_TRACKS) }
        : {}),
      trackNo: Number.isInteger(asNumber(body.track_no)) && asNumber(body.track_no) >= 1 && asNumber(body.track_no) <= 99 ? asNumber(body.track_no) : null,
      musicalKey: str("musical_key", 12),
      isrc: /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc) ? isrc : "",
      ...(account ? { accountId: account.id, emailConfirmed: !!account.email_verified_at } : { emailConfirmed: true }),
    },
  };
}

/** A request's JSON body, or {} when it isn't a plain object. */
export const plainBody = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;

/** The upload id in a finish request: text only, "" for anything else. */
export const readUploadId = (body: Record<string, unknown>) => (typeof body.uploadId === "string" ? body.uploadId : "");

/** The optional in-browser analysis sent with step 2 (complete): kept only when it's sane. */
export function readAnalysis(body: Record<string, unknown>) {
  const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) && v > lo && v < hi ? v : null);
  const peaks =
    Array.isArray(body.peaks) && body.peaks.length <= 400 && body.peaks.every((v) => typeof v === "number" && Number.isFinite(v))
      ? (body.peaks as number[]).map((v) => Math.min(1, Math.max(0, v)))
      : null;
  return { duration: num(body.duration, 0, 60 * 60 * 3), bpm: num(body.bpm, 40, 250), peaks };
}

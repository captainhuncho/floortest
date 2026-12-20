"use client";

/**
 * Details already inside an audio file (ID3 in MP3s, ID3 or INFO chunks in WAVs), read in the sender's browser
 * before upload, so forms come pre-filled. Falls back to the file name ("01 - Artist - Title.wav"). Nothing is uploaded.
 */
export type Tags = {
  title: string;
  artist: string;
  album: string;
  trackNo: number | null;
  bpm: number | null;
  key: string;
  isrc: string;
};

export async function readTags(file: File): Promise<Tags> {
  const fromName = parseFilename(file.name);
  try {
    const { parseBlob } = await import("music-metadata");
    const { common } = await parseBlob(file, { skipCovers: true, duration: false });
    const isrc = (common.isrc?.[0] ?? "").toUpperCase().replace(/-/g, "");
    return {
      title: common.title?.trim() || fromName.title,
      artist: common.artist?.trim() || common.albumartist?.trim() || fromName.artist,
      album: common.album?.trim() ?? "",
      trackNo: common.track?.no && common.track.no >= 1 && common.track.no <= 99 ? common.track.no : fromName.trackNo,
      bpm: common.bpm && common.bpm > 40 && common.bpm < 250 ? Math.round(common.bpm) : null,
      key: (common.key ?? "").trim().slice(0, 12),
      isrc: /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc) ? isrc : "",
    };
  } catch {
    return fromName;
  }
}

/**
 * A track number only when it is clearly one: "01 Title", "1 - Title", "1. Title", "1) Title". A bare number and a
 * space is part of the name ("50 Cent", "99 Problems").
 */
const TRACK_NO = /^(?:(0[1-9])[\s.\-–—)]+|([1-9]\d?)(?:\s*[-–—]\s+|[.)]\s*(?=\D)))(.+)$/;

/**
 * A last part that says which version, not the title: "Extended Mix", "(Ade Remix)", "Master v3", "Live at Fabric",
 * "feat. Ade", "128 BPM", "Part 2". When unsure it counts as one: the title then keeps more of the name, never less.
 */
const VERSION = new RegExp(
  [
    /\b(?:(?:re)?mix|edit|version|dub|vip|bootleg|rework|flip|instrumental|acapella|live|demo|clean|dirty|explicit|extended|original|(?:re)?master(?:ed)?|final|v\d+)(?:\s*\d+)?$/,
    /^\(.*\)$|^\[.*\]$/,
    /^live (?:at|from|in) /,
    /^(?:feat\.?|ft\.?|featuring) /,
    /^(?:part|pt\.?) \w+$/,
    /^\d{2,3} ?bpm$/,
  ]
    .map((r) => r.source)
    .join("|"),
  "i",
);

/**
 * "01 - Artist - Title (Extended Mix).wav" → track 1, artist, title. In "Artist - Album - Title" the album is left out.
 * The expected answers, for the website and the app, are in tests/fixtures/file-names.json.
 */
export function parseFilename(name: string): Tags {
  const whole = name
    .replace(/\.(wav|mp3)$/i, "")
    .replace(/_+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const num = whole.match(TRACK_NO);
  const trackNo = num ? Number(num[1] ?? num[2]) : null;
  const [first, ...rest] = (num ? num[3] : whole).split(/\s+[-–—]\s+/).map((p) => p.trim());
  const empty = { album: "", bpm: null, key: "", isrc: "", trackNo };
  if (!rest.length) return { ...empty, artist: "", title: first };
  // The title is the last part, with any version parts after it.
  let at = rest.length - 1;
  while (at > 0 && VERSION.test(rest[at])) at--;
  return { ...empty, artist: first, title: rest.slice(at).join(" - ") };
}

/**
 * The file's details arrive after the form is on screen (the tag reader loads on first use, which can take seconds), so
 * they fill only the fields still as they started: anything the sender typed or picked meanwhile is kept. Before this
 * (31 Oct), a late read replaced the whole set and wiped a just-typed artist, so the send stopped at "One thing left".
 */
export function fillFromFile(current: Tags, initial: Tags, read: Tags): Tags {
  const keep = <K extends keyof Tags>(k: K): Tags[K] => (current[k] === initial[k] ? read[k] : current[k]);
  return { title: keep("title"), artist: keep("artist"), album: keep("album"), trackNo: keep("trackNo"), bpm: keep("bpm"), key: keep("key"), isrc: keep("isrc") };
}

import "server-only";
import { q, type User } from "./db";
import { completeUpload, IntakeError, startUpload, UploadHeld } from "./intake";
import { scanConfigProblem } from "./scan";
import { storage } from "./storage";

export const SCANNER_TEST_TITLE = "FloorTest scanner recovery check";

/** One second of a quiet, generated PCM tone. No user file or arbitrary destination is accepted by this action. */
function testWave() {
  const rate = 22050;
  const bytes = rate * 2;
  const wave = Buffer.alloc(44 + bytes);
  wave.write("RIFF", 0);
  wave.writeUInt32LE(36 + bytes, 4);
  wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate * 2, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(bytes, 40);
  for (let i = 0; i < rate; i++) {
    const fade = Math.min(1, i / 500, (rate - 1 - i) / 500);
    wave.writeInt16LE(Math.round(2500 * fade * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  }
  return wave;
}

/** Called inside the scan lease, for the signed-in super admin's own desk. */
export async function queueOpsScannerTest(desk: User, ip: string) {
  if (!process.env.SCAN_URL?.trim() || scanConfigProblem()) throw new IntakeError("A configured scanner is required for this test.", 503);
  const pending = await q.get("SELECT 1 FROM uploads WHERE receiver_id = ? AND held_reason = 'ops_test' LIMIT 1", desk.id);
  if (pending) throw new IntakeError("Your desk already has a test upload waiting. Retry it from Jobs.", 409);
  const wave = testWave();
  const { uploadId } = await startUpload(desk, {
    name: desk.name,
    email: desk.email,
    accountId: desk.id,
    emailConfirmed: true,
    title: SCANNER_TEST_TITLE,
    artist: "FloorTest",
    message: "Generated in Ops to verify scanner recovery.",
    releaseStatus: "unreleased",
    aiUse: "none",
    mixStatus: "mastered",
    genre: "",
    originalName: "scanner-recovery-check.wav",
  }, wave.length, ip);
  const upload = await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ? AND receiver_id = ?", uploadId, desk.id);
  if (!upload) throw new Error("Scanner test upload reservation disappeared");
  await (await storage()).put(upload.file_key, wave, "audio/wav");
  try {
    await completeUpload(desk, uploadId, { duration: 1, bpm: null, peaks: null }, { holdForOpsTest: true });
  } catch (e) {
    if (e instanceof UploadHeld && e.reason === "ops_test") return;
    throw e;
  }
  throw new Error("Scanner test upload was not held");
}

import net from "node:net";

/**
 * Talks to clamd (ClamAV's daemon) on this server only: its local socket (`socketPath`, the default on the VPS) or
 * 127.0.0.1. The file is sent with INSTREAM in length-prefixed chunks and is never written to disk here.
 * Protocol: "zINSTREAM\0", then for each chunk a 4-byte big-endian length and the bytes, then four zero bytes;
 * clamd answers "stream: OK\0" or "stream: <Signature> FOUND\0".
 */
const target = ({ socketPath, host = "127.0.0.1", port = 3310 }) => (socketPath ? { path: socketPath } : { host, port });

export async function scanStream(chunks, { timeoutMs = 120_000, ...where } = {}) {
  const socket = net.connect(target(where));
  socket.setTimeout(timeoutMs);
  const reply = new Promise((resolve, reject) => {
    let out = "";
    socket.on("data", (d) => (out += d.toString("utf8")));
    socket.on("end", () => resolve(out));
    socket.on("timeout", () => (socket.destroy(), reject(new Error("clamd timed out"))));
    socket.on("error", reject);
  });
  reply.catch(() => {});
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  const write = (buf) => new Promise((resolve, reject) => socket.write(buf, (e) => (e ? reject(e) : resolve())));
  await write(Buffer.from("zINSTREAM\0"));
  for await (const chunk of chunks) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    // clamd's StreamMaxLength is checked per stream; chunks stay well below its per-chunk limit.
    for (let i = 0; i < bytes.length; i += 1 << 20) {
      const part = bytes.subarray(i, i + (1 << 20));
      const len = Buffer.alloc(4);
      len.writeUInt32BE(part.length);
      await write(Buffer.concat([len, part]));
    }
  }
  await write(Buffer.alloc(4));
  socket.end();
  const text = String(await reply).replace(/\0/g, "").trim();
  if (/^stream: OK$/.test(text)) return { clean: true };
  const found = text.match(/^stream: (.+) FOUND$/);
  if (found) return { clean: false, signature: found[1] };
  throw new Error(`clamd: ${text || "no answer"}`);
}

/** True when clamd answers PING with PONG within 3 seconds. */
export function ping(where = {}) {
  return new Promise((resolve) => {
    const s = net.connect(target(where), () => s.end("zPING\0"));
    let out = "";
    s.on("data", (d) => (out += d));
    s.on("end", () => resolve(out.replace(/\0/g, "").trim() === "PONG"));
    s.on("error", () => resolve(false));
    s.setTimeout(3000, () => (s.destroy(), resolve(false)));
  });
}

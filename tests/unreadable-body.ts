/** Test helper: two bodies a route can't use. One stops halfway, as a dropped connection does; one is far over the limit. */
export const droppedBody = (text: string) => {
  let sent = false;
  return new ReadableStream({
    pull(c) {
      if (sent) return c.error(new Error("aborted"));
      sent = true;
      c.enqueue(new TextEncoder().encode(text));
    },
  });
};

export const withBody = (url: string, method: string, token: string, body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request(url, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers }, body, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) } as RequestInit);

/** [what it is, the body, the answer it should get]; made fresh each time, since a stream is read once. */
export const unusable = () =>
  [
    ["a dropped connection", droppedBody('{"note":"half'), 400],
    ["a dropped connection after whole JSON", droppedBody("{}"), 400],
    ["bad JSON", "{", 400],
    ["a body that's too big", JSON.stringify({ note: "x".repeat(40 * 1024) }), 413],
  ] as [string, BodyInit, number][];

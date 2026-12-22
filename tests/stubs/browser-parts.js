// Stands in for any "use client" file (tests/browser-parts.ts): every name it is asked for is an empty part.
module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? true : typeof name === "string" ? () => null : undefined) });

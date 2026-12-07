export type ClamdTarget = { socketPath?: string; host?: string; port?: number; timeoutMs?: number };
export type ScanVerdict = { clean: true } | { clean: false; signature: string };
export function scanStream(chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>, opts?: ClamdTarget & { timeoutMs?: number }): Promise<ScanVerdict>;
export function ping(where?: ClamdTarget): Promise<boolean>;

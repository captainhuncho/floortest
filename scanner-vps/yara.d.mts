import type { ScanVerdict } from "./clamd.mjs";
export type YaraOptions = { bin?: string; rules: string; timeoutMs?: number };
export function runYara(file: string, opts: YaraOptions): Promise<ScanVerdict>;

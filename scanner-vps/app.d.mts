import type { IncomingMessage, ServerResponse } from "node:http";
import type { ClamdTarget } from "./clamd.mjs";
import type { YaraOptions } from "./yara.mjs";

export function createHandler(deps: {
  secret: string;
  getObject: (key: string) => Promise<AsyncIterable<Uint8Array>>;
  clamd: ClamdTarget;
  yara?: YaraOptions | null;
  maxScans?: number;
  log?: Pick<Console, "log" | "error">;
}): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
export function validKey(key: unknown): boolean;

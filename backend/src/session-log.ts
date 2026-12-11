// JSONL session logging for replay (Phase 4 will read these files back).
// One office event per line; the first line is a "question" record.

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export class SessionLog {
  private readonly path: string;

  constructor(dir: string, sessionId: string, now: Date = new Date()) {
    mkdirSync(dir, { recursive: true });
    const stamp = now.toISOString().replace(/[:.]/g, "-");
    this.path = join(dir, `${stamp}_${sessionId}.jsonl`);
  }

  getPath(): string {
    return this.path;
  }

  write(record: unknown): void {
    appendFileSync(this.path, JSON.stringify(record) + "\n", "utf8");
  }
}

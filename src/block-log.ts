import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * The block log: one line per refused action, written outside the sandbox.
 */
export class BlockLog {
  constructor(private readonly file: string) {
    mkdirSync(dirname(file), { recursive: true });
  }

  /** `line` is the sandbox engine's own description of what was refused. */
  add(line: string, command?: string): void {
    const entry = {
      at: new Date().toISOString(),
      line,
      ...(command ? { command } : {}),
    };
    appendFileSync(this.file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  }
}

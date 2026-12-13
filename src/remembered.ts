import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Hosts a person approved in an earlier session. Approving the same host on
 * every run was the main complaint about the first version, so a decision is
 * remembered and the host is allowed next time, with a notice.
 */
export class RememberedHosts {
  constructor(private readonly file: string) {}

  private read(): Record<string, string> {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, string>;
    } catch {
      return {};
    }
  }

  list(): string[] {
    return Object.keys(this.read());
  }

  has(host: string): boolean {
    return Object.hasOwn(this.read(), host);
  }

  add(host: string): void {
    const entries = this.read();
    entries[host] = new Date().toISOString();
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, JSON.stringify(entries, null, 2), { mode: 0o600 });
    renameSync(temporary, this.file);
  }

  exists(): boolean {
    return existsSync(this.file);
  }
}

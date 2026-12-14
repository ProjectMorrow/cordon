import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export type RequestKind = 'network' | 'push';

export interface AccessRequest {
  id: string;
  kind: RequestKind;
  /** What is being asked for, such as a host name. */
  target: string;
  reason: string;
  createdAt: string;
  status: 'pending' | 'approved' | 'denied';
  decidedAt?: string;
}

/**
 * Every request for extra access lives in a file, in a folder outside the
 * sandbox. A person decides from another terminal. The agent can only wait.
 */
export class RequestStore {
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  private fileFor(id: string): string {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error('Invalid request id');
    return join(this.dir, `${id}.json`);
  }

  create(request: Omit<AccessRequest, 'id' | 'createdAt' | 'status'>): AccessRequest {
    const full: AccessRequest = {
      ...request,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: 'pending',
    };
    // Write to a temporary name and move it into place so a reader never
    // sees a half-written file.
    const target = this.fileFor(full.id);
    const temporary = `${target}.tmp`;
    writeFileSync(temporary, JSON.stringify(full, null, 2), { mode: 0o600 });
    renameSync(temporary, target);
    return full;
  }

  get(id: string): AccessRequest | null {
    const file = this.fileFor(id);
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8')) as AccessRequest;
  }

  list(): AccessRequest[] {
    return readdirSync(this.dir)
      .filter(name => name.endsWith('.json'))
      .map(name => JSON.parse(readFileSync(join(this.dir, name), 'utf8')) as AccessRequest)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  decide(id: string, status: 'approved' | 'denied'): AccessRequest {
    const request = this.get(id);
    if (!request) throw new Error(`No request with id ${id}`);
    request.status = status;
    request.decidedAt = new Date().toISOString();
    writeFileSync(this.fileFor(id), JSON.stringify(request, null, 2), { mode: 0o600 });
    return request;
  }

  /**
   * Wait for a person to decide a request. Refuses when they say no or do
   * not answer in time.
   */
  async waitFor(id: string, timeoutSeconds: number): Promise<{ allowed: boolean; reason: string }> {
    const deadline = Date.now() + timeoutSeconds * 1000;
    while (Date.now() < deadline) {
      const current = this.get(id);
      if (current?.status === 'approved') return { allowed: true, reason: 'approved' };
      if (current?.status === 'denied') {
        return { allowed: false, reason: `A person denied access to ${current.target}.` };
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    this.decide(id, 'denied');
    const target = this.get(id)?.target ?? 'the request';
    return {
      allowed: false,
      reason: `Nobody approved access to ${target} within ${timeoutSeconds} seconds.`,
    };
  }
}

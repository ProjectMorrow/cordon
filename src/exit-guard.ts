/**
 * Watch for pushes leaving through the proxy. A push to a git host is an
 * "exit": cordon writes an exit record for it before letting it through.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { RequestDecision } from '@anthropic-ai/sandbox-runtime';
import type { ExitRecord } from './exit-record.js';

/** The largest push header cordon will read to learn which commits leave. */
const MAX_PUSH_HEADER_BYTES = 256 * 1024;

/**
 * Pull the commits out of the first request of a git push. The request lists
 * one line per ref: the old commit, the new commit, and the ref name.
 */
export function extractPushedShas(body: string): string[] {
  const shas = new Set<string>();
  const pattern = /([0-9a-f]{40}) ([0-9a-f]{40}) refs\//g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(body)) !== null) {
    const next = match[2];
    // All zeroes means the ref is being deleted.
    if (!/^0+$/.test(next)) shas.add(next);
  }
  return [...shas];
}

async function readHead(request: Request): Promise<string> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_PUSH_HEADER_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    total += value.byteLength;
  }
  void reader.cancel().catch(() => undefined);
  return Buffer.concat(chunks).toString('latin1');
}

export interface PushExit {
  at: string;
  host: string;
  commits: string[];
  recordId?: string;
}

export interface ExitGuardOptions {
  /** Hosts whose pushes are recorded. */
  hosts: string[];
  /** Called to write a record for the commits leaving. */
  record(commits: string[]): Promise<ExitRecord | null>;
  /** Every push is appended here, recorded or not. */
  log(exit: PushExit): void;
}

/**
 * The request filter handed to the sandbox engine's proxy. It allows
 * everything except that a push to a recorded host is let through only after
 * its exit record has been written.
 */
export function makeExitGuard(options: ExitGuardOptions) {
  const recorded = new Set(options.hosts.map(host => host.toLowerCase()));
  return async (request: Request): Promise<RequestDecision> => {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    const isPush =
      request.method.toUpperCase() === 'POST' && url.pathname.endsWith('/git-receive-pack');
    if (!isPush || !recorded.has(host)) return { action: 'allow' };

    const shas = extractPushedShas(await readHead(request));
    let record: ExitRecord | null = null;
    try {
      record = await options.record(shas);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        action: 'deny',
        status:  502,
        reason: `cordon could not write an exit record for this push, so it was refused: ${message}`,
      };
    }
    options.log({ at: new Date().toISOString(), host, commits: shas, recordId: record?.id });
    return { action: 'allow' };
  };
}

/** One line per push, kept outside the sandbox. */
export class ExitLog {
  private readonly file: string;
  constructor(file: string) {
    mkdirSync(join(file, '..'), { recursive: true });
    this.file = file;
  }
  add(entry: PushExit): void {
    appendFileSync(this.file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  }
}

/** A short stable id for a record, from what it covers. */
export function recordIdFor(session: string, commits: string[]): string {
  return createHash('sha256').update(`${session}:${commits.join(',')}`).digest('hex').slice(0, 16);
}

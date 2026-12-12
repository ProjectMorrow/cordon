import { describe, expect, it } from 'vitest';
import type { RequestDecision } from '@anthropic-ai/sandbox-runtime';
import { ExitLog, extractPushedShas, makeExitGuard } from '../src/exit-guard.js';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const ZERO = '0'.repeat(40);

function pushRequest(url: string, method = 'POST', body = ''): Request {
  return new Request(url, { method, body: body || undefined });
}

describe('exit guard', () => {
  it('finds the commits a push sends out', () => {
    const body = `001e${OLD} ${NEW} refs/heads/main\u0000 report-status\n0000`;
    expect(extractPushedShas(body)).toEqual([NEW]);
    // A ref deletion is not a commit leaving.
    expect(extractPushedShas(`001e${OLD} ${ZERO} refs/heads/old\u0000\n0000`)).toEqual([]);
    expect(extractPushedShas('')).toEqual([]);
  });

  it('writes a record before a push to a recorded host goes out', async () => {
    const recorded: string[][] = [];
    const logs: string[] = [];
    const dir = mkdtempSync(join(tmpdir(), 'cordon-exit-'));
    const log = new ExitLog(join(dir, 'exit-log.jsonl'));
    const guard = makeExitGuard({
      hosts: ['github.com'],
      record: async commits => {
        recorded.push(commits);
        return {
          version: 1,
          id: 'r1',
          createdAt: '',
          project: '',
          agentCommand: '',
          session: '',
          commits: [],
          userMessages: [],
          blockedActions: 0,
          userMessagesSource: '',
        };
      },
      log: exit => log.add(exit),
    });
    const body = `001e${OLD} ${NEW} refs/heads/main\u0000\n0000`;
    const decision = await guard(pushRequest('https://github.com/acme/app.git/git-receive-pack', 'POST', body));
    expect(decision.action).toBe('allow');
    expect(recorded).toEqual([[NEW]]);
    const line = JSON.parse(readFileSync(join(dir, 'exit-log.jsonl'), 'utf8'));
    expect(line.recordId).toBe('r1');
    expect(line.commits).toEqual([NEW]);
  });

  it('does not touch fetches, other hosts, or hosts that are not recorded', async () => {
    let calls = 0;
    const guard = makeExitGuard({
      hosts: ['github.com'],
      record: async () => {
        calls += 1;
        return null;
      },
      log: () => undefined,
    });
    const fetch: RequestDecision = await guard(
      pushRequest('https://github.com/acme/app.git/info/refs?service=git-upload-pack', 'GET')
    );
    expect(fetch.action).toBe('allow');
    const other: RequestDecision = await guard(
      pushRequest('https://gitlab.com/acme/app.git/git-receive-pack', 'POST', '')
    );
    expect(other.action).toBe('allow');
    expect(calls).toBe(0);
  });

  it('refuses the push when no record can be written', async () => {
    const guard = makeExitGuard({
      hosts: ['github.com'],
      record: async () => {
        throw new Error('disk full');
      },
      log: () => undefined,
    });
    const decision = await guard(
      pushRequest('https://github.com/acme/app.git/git-receive-pack', 'POST', '')
    );
    expect(decision.action).toBe('deny');
    expect(decision.reason).toContain('disk full');
  });
});

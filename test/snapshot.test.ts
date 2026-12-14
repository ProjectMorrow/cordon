import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSnapshot, snapshotMarkdown } from '../src/snapshot.js';

function session(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cordon-session-'));
  mkdirSync(join(dir, 'requests'));
  mkdirSync(join(dir, 'exit-records'));
  const exitRecord = {
    version: 1,
    id: 'r1',
    createdAt: '2026-12-15T10:00:00.000Z',
    project: '/work/app',
    agentCommand: 'claude',
    session: dir,
    commits: [{ sha: 'a'.repeat(40), subject: 'Fix login' }],
    userMessages: ['Fix the login bug', 'Also add a test'],
    blockedActions: 2,
    blockedExamples: ['deny network-outbound evil.example:443'],
    userMessagesSource: 'Claude Code session file (1 file)',
  };
  writeFileSync(join(dir, 'exit-record.json'), JSON.stringify(exitRecord));
  writeFileSync(join(dir, 'exit-records', 'push.json'), '{}');
  writeFileSync(join(dir, 'requests', 'one.json'), JSON.stringify({ target: 'example.com:*', status: 'approved' }));
  writeFileSync(join(dir, 'requests', 'two.json'), JSON.stringify({ target: 'evil.example:*', status: 'denied' }));
  writeFileSync(
    join(dir, 'traffic-log.jsonl'),
    [
      JSON.stringify({ method: 'GET', host: 'api.github.com', path: '/user', status: 200 }),
      JSON.stringify({ method: 'GET', host: 'api.github.com', path: '/repos', status: 200 }),
      JSON.stringify({ method: 'POST', host: 'evil.example', path: '/x', refused: 'not allowed' }),
      '{not json',
    ].join('\n')
  );
  writeFileSync(join(dir, 'block-log.jsonl'), `${JSON.stringify({ line: 'deny network-outbound evil.example:443' })}\n`);
  return dir;
}

describe('session snapshot', () => {
  it('brings the records of a session together', () => {
    const snapshot = buildSnapshot(session());
    expect(snapshot.commits.map(commit => commit.subject)).toEqual(['Fix login']);
    expect(snapshot.userMessages).toEqual(['Fix the login bug', 'Also add a test']);
    expect(snapshot.requests).toEqual([
      { target: 'evil.example:*', status: 'denied' },
      { target: 'example.com:*', status: 'approved' },
    ]);
    expect(snapshot.traffic).toEqual([
      { host: 'api.github.com', requests: 2, refused: 0, lastStatus: 200 },
      { host: 'evil.example', requests: 1, refused: 1 },
    ]);
    expect(snapshot.blocked).toEqual(['deny network-outbound evil.example:443']);
    expect(snapshot.exitRecords).toBe(1);
  });

  it('is readable as a report and survives an empty session', () => {
    const empty = mkdtempSync(join(tmpdir(), 'cordon-empty-session-'));
    const markdown = snapshotMarkdown(buildSnapshot(empty));
    expect(markdown).toContain('# cordon session');
    expect(markdown).toContain('None.');
    const full = snapshotMarkdown(buildSnapshot(session()));
    expect(full).toContain('| api.github.com | 2 | 0 | 200 |');
    expect(full).toContain('- evil.example:*: denied');
    expect(full).toContain('aaaaaaa Fix login');
  });
});

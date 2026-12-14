import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildExitRecord,
  commitFactsFor,
  commitsSince,
  git,
  readUserMessages,
  writeRecordNote,
} from '../src/exit-record.js';

function gitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cordon-git-'));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.name', 'Test']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  writeFileSync(join(dir, 'a.txt'), 'a');
  git(dir, ['add', 'a.txt']);
  git(dir, ['commit', '-q', '-m', 'first']);
  return dir;
}

function fakeHome(project: string, entries: unknown[]): string {
  const home = mkdtempSync(join(tmpdir(), 'cordon-home-'));
  const folder = join(home, '.claude', 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, 'session.jsonl'),
    entries.map(entry => JSON.stringify(entry)).join('\n') + '\n'
  );
  return home;
}

describe('exit record', () => {
  it('lists only the commits made during the session', () => {
    const repo = gitRepo();
    const startedAt = Date.now() + 1000;
    execFileSync('sleep', ['1.1']);
    writeFileSync(join(repo, 'b.txt'), 'b');
    git(repo, ['add', 'b.txt']);
    git(repo, ['commit', '-q', '-m', 'second']);
    const commits = commitsSince(repo, startedAt);
    expect(commits.map(commit => commit.subject)).toEqual(['second']);
  });

  it('handles a repository that has no commits yet', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cordon-empty-'));
    git(dir, ['init', '-q']);
    expect(commitsSince(dir, 0)).toEqual([]);
    const record = buildExitRecord(
      { session: dir, project: dir, agentCommand: 'sh', startedAt: 0, blockedActions: 0, id: 'r' },
      '/nonexistent'
    );
    expect(record.commits).toEqual([]);
  });

  it('keeps the person messages and drops tool results and reminders', () => {
    const home = fakeHome('/work/project', [
      { type: 'user', message: { role: 'user', content: 'Fix the login bug' } },
      {
        type: 'user',
        message: {
          role: 'user',
          content: [
            { type: 'text', text: '<system-reminder>hidden</system-reminder>' },
            { type: 'tool_result', content: 'output' },
          ],
        },
      },
      { type: 'assistant', message: { role: 'assistant', content: 'Done' } },
      { type: 'user', message: { role: 'user', content: 'Also add a test' } },
      { type: 'user', message: { role: 'user', content: 'Also add a test' } },
    ]);
    const result = readUserMessages('claude', '/work/project', 0, home);
    expect(result.messages).toEqual(['Fix the login bug', 'Also add a test']);
  });

  it('says plainly when the agent is not understood', () => {
    const result = readUserMessages(null, '/work/project', 0, '/nonexistent');
    expect(result.messages).toEqual([]);
    expect(result.source).toContain('not read');
  });

  it('does not mistake a command that mentions an agent for that agent', () => {
    const home = fakeHome('/work/project', [
      { type: 'user', message: { role: 'user', content: 'private' } },
    ]);
    const record = buildExitRecord(
      {
        session: '',
        project: '/work/project',
        agentCommand: 'sh -c cat ~/.claude/settings.json',
        startedAt: 0,
        blockedActions: 0,
        id: 'r',
      },
      home
    );
    expect(record.userMessages).toEqual([]);
    expect(record.userMessagesSource).toContain('not read');
  });

  it('builds a record from what cordon saw and notes each commit', () => {
    const repo = gitRepo();
    const home = fakeHome(repo, [
      { type: 'user', message: { role: 'user', content: 'Add the first file' } },
    ]);
    const record = buildExitRecord(
      {
        session: join(home, 'session'),
        project: repo,
        agentCommand: 'claude',
        agent: 'claude',
        startedAt: 0,
        blockedActions: 3,
        blockedLines: ['deny network-outbound a.example:443', 'deny file-write ~/x'],
        id: 'record-1',
      },
      home
    );
    expect(record.commits.map(commit => commit.subject)).toEqual(['first']);
    expect(record.userMessages).toEqual(['Add the first file']);
    expect(record.blockedActions).toBe(3);
    expect(record.blockedExamples).toEqual(['deny network-outbound a.example:443', 'deny file-write ~/x']);

    writeRecordNote(repo, record);
    expect(git(repo, ['notes', '--ref=cordon', 'show', record.commits[0].sha])).toContain(
      'cordon record record-1'
    );
    // The commit itself is untouched.
    expect(git(repo, ['rev-parse', 'HEAD'])).toBe(record.commits[0].sha);
  });
});

describe('a commit made before the session', () => {
  it('is known by its id', () => {
    const dir = gitRepo();
    const sha = git(dir, ['rev-parse', 'HEAD']);
    expect(commitFactsFor(dir, [sha])).toEqual([{ sha, subject: 'first', author: 'Test' }]);
    // An id git does not know is listed by id only.
    expect(commitFactsFor(dir, [sha, '0'.repeat(40)])).toEqual([
      { sha, subject: 'first', author: 'Test' },
      { sha: '0'.repeat(40), subject: '', author: '' },
    ]);
    expect(commitFactsFor(dir, [])).toEqual([]);
  });
});

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { firstAgent } from './policy.js';

export interface CommitFacts {
  sha: string;
  subject: string;
  author: string;
}

/** What cordon knows about a session without asking the agent anything. */
export interface ExitRecord {
  version: 1;
  id: string;
  createdAt: string;
  project: string;
  agentCommand: string;
  /** The session folder this record belongs to. */
  session: string;
  /** Commits made while the session ran, oldest first. */
  commits: CommitFacts[];
  /** The user's own messages, exactly as recorded by the agent. */
  userMessages: string[];
  blockedActions: number;
  /** The first refused actions, in the engine's words. */
  blockedExamples: string[];
  /** Where the user messages came from, or why there are none. */
  userMessagesSource: string;
}

/** Point a git note at each commit, without changing the commit itself. */
export function writeRecordNote(project: string, record: ExitRecord): void {
  if (!isGitRepo(project)) return;
  for (const commit of record.commits) {
    // A commit git here does not know cannot take a note.
    if (!commit.subject && !commit.author) continue;
    // A note points at the commit without changing it.
    git(project, [
      'notes',
      '--ref=cordon',
      'add',
      '-f',
      '-m',
      `cordon record ${record.id}\n${record.userMessagesSource}\nBlocked actions: ${record.blockedActions}`,
      commit.sha,
    ]);
  }
}

/** What is known about commits by their ids, including ones made before the session. */
export function commitFactsFor(cwd: string, shas: string[]): CommitFacts[] {
  const format = '%H%x1f%s%x1f%an';
  const facts: CommitFacts[] = [];
  for (const sha of shas) {
    // One at a time: git refuses the whole call when one id is unknown, and
    // that must not stop the others being listed.
    try {
      const [found = '', subject = '', author = ''] = git(cwd, ['show', '-s', `--format=${format}`, sha])
        .trim()
        .split('\x1f');
      if (found === sha) facts.push({ sha, subject, author });
    } catch {
      // Not in this repository: the record lists it by id only.
      facts.push({ sha, subject: '', author: '' });
    }
  }
  return facts;
}

export function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function isGitRepo(cwd: string): boolean {
  try {
    return git(cwd, ['rev-parse', '--is-inside-work-tree']) === 'true';
  } catch {
    return false;
  }
}

function hasCommits(cwd: string): boolean {
  try {
    git(cwd, ['rev-parse', '--verify', 'HEAD']);
    return true;
  } catch {
    return false;
  }
}

/** Commits reachable from HEAD that were made at or after `since` (ms). */
export function commitsSince(cwd: string, since: number): CommitFacts[] {
  // A new repository has no commits to list.
  if (!hasCommits(cwd)) return [];
  const sinceIso = new Date(since).toISOString();
  const format = '%H%x1f%s%x1f%an';
  const output = git(cwd, ['log', '--reverse', `--since=${sinceIso}`, `--format=${format}`, 'HEAD']);
  if (!output) return [];
  return output.split('\n').map(line => {
    const [sha = '', subject = '', author = ''] = line.split('\x1f');
    return { sha, subject, author };
  });
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(part => part && typeof part === 'object' && (part as { type?: string }).type === 'text')
    .map(part => (part as { text?: string }).text ?? '')
    .join('\n')
    .trim();
}

/**
 * Read the user's own messages from an agent's session file. Only Claude Code
 * is understood today; other agents yield an empty list with a reason.
 */
export function readUserMessages(
  agent: string | null,
  project: string,
  since: number,
  home: string = homedir()
): { messages: string[]; source: string } {
  if (agent !== 'claude') {
    return { messages: [], source: 'not read: only Claude Code session files are understood' };
  }
  const encoded = project.replace(/[^a-zA-Z0-9]/g, '-');
  const folder = join(home, '.claude', 'projects', encoded);
  if (!existsSync(folder)) {
    return { messages: [], source: 'not read: no Claude Code session folder for this project' };
  }
  const files = readdirSync(folder)
    .filter(name => name.endsWith('.jsonl'))
    .map(name => join(folder, name))
    .filter(file => statSync(file).mtimeMs >= since)
    .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
  if (files.length === 0) {
    return { messages: [], source: 'not read: no Claude Code session file was updated' };
  }
  const messages: string[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      let entry: unknown;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const record = entry as {
        type?: string;
        message?: { role?: string; content?: unknown };
        timestamp?: string;
      };
      if (record.type !== 'user' || record.message?.role !== 'user') continue;
      if (record.timestamp && Date.parse(record.timestamp) < since) continue;
      const text = textOf(record.message.content);
      // Tool results and reminders arrive as user messages but are not the
      // person speaking.
      if (!text || text.startsWith('<system-reminder>') || text.startsWith('[Request interrupted')) {
        continue;
      }
      if (seen.has(text)) continue;
      seen.add(text);
      messages.push(text);
    }
  }
  return { messages, source: `Claude Code session file (${files.length} file${files.length === 1 ? '' : 's'})` };
}

export function buildExitRecord(
  input: {
    session: string;
    project: string;
    agentCommand: string;
    /** The known agent, if any. */
    agent?: string | null;
    startedAt: number;
    blockedActions: number;
    blockedLines?: string[];
    id: string;
  },
  home: string = homedir()
): ExitRecord {
  const commits = isGitRepo(input.project) ? commitsSince(input.project, input.startedAt) : [];
  const { messages, source } = readUserMessages(
    input.agent ?? firstAgent([input.agentCommand.split(' ')[0] ?? '']),
    input.project,
    input.startedAt,
    home
  );
  return {
    version: 1,
    id: input.id,
    createdAt: new Date().toISOString(),
    project: input.project,
    agentCommand: input.agentCommand,
    session: input.session,
    commits,
    userMessages: messages,
    blockedActions: input.blockedActions,
    blockedExamples: (input.blockedLines ?? []).slice(-20),
    userMessagesSource: source,
  };
}

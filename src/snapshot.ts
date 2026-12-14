import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';

/**
 * A session snapshot: everything cordon knows about one session, brought
 * together as a short report that can be read or pasted into a pull request.
 * Nothing in it comes from the agent's own account of itself.
 */
export interface Snapshot {
  session: string;
  startedAt?: string;
  agent?: string;
  project?: string;
  commits: { sha: string; subject: string }[];
  userMessages: string[];
  userMessagesSource?: string;
  /** Requests for a host outside the policy. */
  requests: { target: string; status: string }[];
  /** Hosts contacted, with how many requests each received. */
  traffic: { host: string; requests: number; refused: number; lastStatus?: number }[];
  blocked: string[];
  exitRecords: number;
}

interface Line { [key: string]: unknown }

function readJsonLines(file: string): Line[] {
  if (!existsSync(file)) return [];
  const lines: Line[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      lines.push(JSON.parse(line) as Line);
    } catch {
      /* a half-written last line is ignored */
    }
  }
  return lines;
}

function readJson(file: string): Line | null {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Line;
  } catch {
    return null;
  }
}

/** Build the snapshot of the session folder `dir`. */
export function buildSnapshot(dir: string): Snapshot {
  const traffic = new Map<string, { host: string; requests: number; refused: number; lastStatus?: number }>();
  for (const entry of readJsonLines(join(dir, 'traffic-log.jsonl'))) {
    const host = String(entry.host ?? '');
    if (!host) continue;
    const item = traffic.get(host) ?? { host, requests: 0, refused: 0 };
    item.requests += 1;
    if (typeof entry.status === 'number') item.lastStatus = entry.status;
    if (entry.refused !== undefined) item.refused += 1;
    traffic.set(host, item);
  }

  const record = readJson(join(dir, 'exit-record.json'));
  const recordsDir = join(dir, 'exit-records');
  const exitRecords = existsSync(recordsDir)
    ? readdirSync(recordsDir).filter(name => name.endsWith('.json')).length
    : 0;

  const requests = existsSync(join(dir, 'requests'))
    ? readdirSync(join(dir, 'requests'))
        .filter(name => name.endsWith('.json'))
        .map(name => readJson(join(dir, 'requests', name)))
        .filter((item): item is Line => item !== null)
        .map(item => ({ target: String(item.target ?? ''), status: String(item.status ?? '') }))
        .sort((a, b) => a.target.localeCompare(b.target))
    : [];

  const commitsRaw = Array.isArray(record?.commits) ? (record.commits as Line[]) : [];
  const messages = Array.isArray(record?.userMessages) ? (record.userMessages as string[]) : [];

  return {
    session: basename(dir),
    startedAt: record?.createdAt ? String(record.createdAt) : undefined,
    agent: record?.agentCommand ? String(record.agentCommand) : undefined,
    project: record?.project ? String(record.project) : undefined,
    commits: commitsRaw.map(commit => ({ sha: String(commit.sha ?? ''), subject: String(commit.subject ?? '') })),
    userMessages: messages,
    userMessagesSource: record?.userMessagesSource ? String(record.userMessagesSource) : undefined,
    requests,
    traffic: [...traffic.values()].sort((a, b) => b.requests - a.requests),
    blocked: readJsonLines(join(dir, 'block-log.jsonl'))
      .map(entry => String(entry.line ?? ''))
      .filter(Boolean)
      .slice(-50),
    exitRecords,
  };
}

function short(sha: string): string {
  return sha.slice(0, 7);
}

/** The snapshot as plain Markdown. */
export function snapshotMarkdown(s: Snapshot): string {
  const lines: string[] = [];
  lines.push(`# cordon session ${s.session}`, '');
  if (s.startedAt) lines.push(`Record written: ${s.startedAt}`);
  if (s.agent) lines.push(`Agent: ${s.agent}`);
  if (s.project) lines.push(`Project: ${s.project}`);
  lines.push('');
  lines.push('## What was asked', '');
  if (s.userMessages.length === 0) {
    lines.push(s.userMessagesSource ? `No messages were read. ${s.userMessagesSource}.` : 'No messages were read.');
  } else {
    s.userMessages.forEach((message, index) => {
      const text = message.replace(/\s+/g, ' ').slice(0, 300);
      lines.push(`${index + 1}. ${text}`);
    });
  }
  lines.push('');
  lines.push('## Commits', '');
  if (s.commits.length === 0) lines.push('None.');
  for (const commit of s.commits) lines.push(`- ${short(commit.sha)} ${commit.subject}`);
  lines.push('');
  lines.push('## Network', '');
  lines.push('| Host | Requests | Refused | Last answer |', '| --- | --- | --- | --- |');
  for (const item of s.traffic) {
    lines.push(`| ${item.host} | ${item.requests} | ${item.refused} | ${item.lastStatus ?? ''} |`);
  }
  lines.push('');
  lines.push('## Requests for hosts outside the policy', '');
  if (s.requests.length === 0) lines.push('None.');
  for (const request of s.requests) lines.push(`- ${request.target}: ${request.status}`);
  lines.push('');
  lines.push('## Refused actions', '');
  if (s.blocked.length === 0) lines.push('None recorded.');
  for (const line of s.blocked) lines.push(`- ${line}`);
  lines.push('');
  lines.push('## Exit records', '');
  lines.push(s.exitRecords > 0 ? `${s.exitRecords} written before pushes.` : 'None.');
  return `${lines.join('\n')}\n`;
}

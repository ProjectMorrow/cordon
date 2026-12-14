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

/**
 * Git sends a token as a username and password pair. Inside the sandbox the
 * password is the placeholder, so the real value is put back here, on the
 * host, just before the request goes out.
 */
export function restoreBasicAuth(authorization: string | null, realSecret: string): string | null {
  if (!authorization) return null;
  const [scheme, encoded] = authorization.split(' ');
  if (scheme?.toLowerCase() !== 'basic' || !encoded) return null;
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  const separator = decoded.indexOf(':');
  if (separator < 0) return null;
  const password = decoded.slice(separator + 1);
  if (!password.startsWith('fake_value_')) return null;
  const credentials = Buffer.from(`${decoded.slice(0, separator)}:${realSecret}`).toString('base64');
  return `Basic ${credentials}`;
}

export interface ExitGuardOptions {
  /** Hosts whose pushes are recorded. */
  hosts: string[];
  /** Called to write a record for the commits leaving. */
  record(commits: string[]): Promise<ExitRecord | null>;
  /** Every push is appended here, recorded or not. */
  log(exit: PushExit): void;
  /** The real secret for a host, when the policy gives one. */
  secretForHost?: (host: string) => string | undefined;
  /** Headers that were changed, for the log. */
  onSubstitute?: (host: string) => void;
  /** Connections cordon holds the credential for, keyed by host. */
  connections?: Map<string, ConnectionRule[]>;
  /** The token for this run, which the agent presents in place of a credential. */
  runToken?: string;
  /**
   * Hosts listed in `network.shadowDeny`. Requests to them go through, and are
   * written down as ones the rule would have refused.
   */
  shadowDeny?: string[];
  /** Asks a person before a push is sent. Absent means no approval is needed. */
  approvePush?: () => Promise<{ allowed: boolean; reason: string }>;
}

/**
 * The request filter handed to the sandbox engine's proxy. It allows
 * everything except that a push to a recorded host is let through only after
 * its exit record has been written.
 */
export function makeExitGuard(options: ExitGuardOptions) {
  const recorded = new Set(options.hosts.map(host => host.toLowerCase()));
  const secretForHost = options.secretForHost ?? (() => undefined);
  const restoreHeader = (request: Request, host: string): RequestDecision | null => {
    const real = secretForHost(host);
    if (!real) return null;
    const restored = restoreBasicAuth(request.headers.get('authorization'), real);
    if (!restored) return null;
    options.onSubstitute?.(host);
    return { action: 'allow', removeHeaders: ['authorization'], setHeaders: [['Authorization', restored]] };
  };

  const shadowDeny = new Set((options.shadowDeny ?? []).map(host => host.toLowerCase()));
  const rules = options.connections ?? new Map<string, ConnectionRule[]>();
  const runToken = options.runToken ?? '';

  const decide = async (request: Request): Promise<RequestDecision> => {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();

    const matching = (rules.get(host) ?? []).filter(
      rule => url.pathname === rule.pathPrefix || url.pathname.startsWith(`${rule.pathPrefix}/`) || rule.pathPrefix === ''
    );
    if (matching.length > 0) {
      const rule = matching[0];
      const presented = rule.auth === 'bearer'
        ? request.headers.get('authorization')
        : request.headers.get(rule.headerName);
      const decision = decideBinding({
        rule,
        path: url.pathname.slice(rule.pathPrefix.length) || '/',
        authorization: request.headers.get('authorization'),
        customHeader: rule.auth === 'header' ? presented : null,
        runToken,
        realSecret: secretForHost(host),
      });
      // The connection's name is kept on the decision so the log shows it.
      type Tagged = RequestDecision & { connection?: string; shadow?: string };
      const tagged: Tagged =
        decision === null
          ? { action: 'allow', connection: rule.name }
          : decision.action === 'deny'
            ? { action: 'deny', status: decision.status ?? 403, reason: decision.reason, connection: rule.name }
            : {
                action: 'allow',
                removeHeaders: [decision.header[0]],
                setHeaders: [decision.header],
                connection: rule.name,
              };
      if (tagged.action === 'allow' && decision?.action === 'allow') options.onSubstitute?.(host);
      return tagged;
    }

    const restore = restoreHeader(request, host);
    const isPush =
      request.method.toUpperCase() === 'POST' && url.pathname.endsWith('/git-receive-pack');
    if (!isPush || !recorded.has(host)) return restore ?? { action: 'allow' };

    const shas = extractPushedShas(await readHead(request));
    if (options.approvePush) {
      const answer = await options.approvePush();
      if (!answer.allowed) {
        return { action: 'deny', status: 403, reason: `cordon: the push was not approved. ${answer.reason}` };
      }
    }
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
    return restore ?? { action: 'allow' };
  };

  return async (request: Request): Promise<RequestDecision> => {
    const decision = await decide(request);
    const host = new URL(request.url).hostname.toLowerCase();
    if (!shadowDeny.has(host)) return decision;
    // Kept on the decision so the log shows what the rule would have refused.
    return { ...decision, shadow: 'network.deny' } as RequestDecision;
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

export interface TrafficEntry {
  at: string;
  method: string;
  host: string;
  /** The path without its query, which may hold secrets. */
  path: string;
  status?: number;
  refused?: string;
  /** The rule that would have refused this request, when it is not yet enforced. */
  shadow?: string;
  /** The name of the connection in the policy, when the request went to one. */
  connection?: string;
}

/** One line for every request that leaves through cordon, allowed or refused. */
export class TrafficLog {
  private readonly file: string;
  constructor(file: string) {
    mkdirSync(join(file, '..'), { recursive: true });
    this.file = file;
  }
  add(entry: TrafficEntry): void {
    appendFileSync(this.file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  }
}

/**
 * Wrap a request filter so that every request is written down: its method,
 * host and path, and the answer it got.
 */
export function withTrafficLog(
  inner: (request: Request) => Promise<RequestDecision>,
  log: TrafficLog
): (request: Request) => Promise<RequestDecision> {
  return async (request: Request) => {
    const url = new URL(request.url);
    const entry: TrafficEntry = {
      at: new Date().toISOString(),
      method: request.method,
      host: url.hostname,
      path: url.pathname,
    };
    let decision: RequestDecision;
    try {
      decision = await inner(request);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      log.add({ ...entry, refused: reason });
      throw error;
    }
    const tagged = decision as RequestDecision & { connection?: string; shadow?: string };
    if (tagged.connection) entry.connection = tagged.connection;
    if (tagged.shadow) entry.shadow = tagged.shadow;
    if (decision.action === 'deny') {
      log.add({ ...entry, refused: decision.reason ?? 'refused' });
      return decision;
    }
    return {
      ...decision,
      onResponse: status => {
        log.add({ ...entry, status });
        void decision.onResponse?.(status, {});
      },
    };
  };
}

/** A short stable id for a record, from what it covers. */
export function recordIdFor(session: string, commits: string[]): string {
  return createHash('sha256').update(`${session}:${commits.join(',')}`).digest('hex').slice(0, 16);
}

/** A connection as the guard needs it. */
export interface ConnectionRule {
  name: string;
  host: string;
  /** The path prefix every request to this connection must have. */
  pathPrefix: string;
  auth: 'bearer' | 'header';
  headerName: string;
  allowedPaths: string[];
}

/** Turn the policy's connections into rules, keyed by host. */
export function connectionRules(
  connections: Record<string, { baseUrl: string; auth?: 'bearer' | 'header'; headerName?: string; allowedPaths?: string[] }>
): Map<string, ConnectionRule[]> {
  const rules = new Map<string, ConnectionRule[]>();
  for (const [name, connection] of Object.entries(connections)) {
    let url: URL;
    try {
      url = new URL(connection.baseUrl);
    } catch {
      continue;
    }
    const rule: ConnectionRule = {
      name,
      host: url.hostname.toLowerCase(),
      pathPrefix: url.pathname.replace(/\/$/, ''),
      auth: connection.auth ?? 'bearer',
      headerName: connection.headerName ?? 'X-Api-Key',
      allowedPaths: connection.allowedPaths ?? [],
    };
    rules.set(rule.host, [...(rules.get(rule.host) ?? []), rule]);
  }
  return rules;
}

export type BindingDecision =
  | { action: 'allow'; name: string; header: [string, string] }
  | { action: 'deny'; reason: string; status?: number }
  | null;

/**
 * Decide what to do with a request to a connection cordon holds the
 * credential for. The agent must present the token for this run in place of
 * the credential, or send no credential at all. A request that carries some
 * other credential is refused, because it did not come through cordon.
 */
export function decideBinding(input: {
  rule: ConnectionRule;
  path: string;
  authorization: string | null;
  customHeader: string | null;
  runToken: string;
  realSecret: string | undefined;
}): BindingDecision {
  const { rule } = input;
  const presented = rule.auth === 'bearer' ? input.authorization : input.customHeader;
  const expected = rule.auth === 'bearer' ? `Bearer ${input.runToken}` : input.runToken;
  if (presented !== null && presented !== '' && presented !== expected) {
    return {
      action: 'deny',
      reason: `cordon: connection "${rule.name}" must be called with the token for this run, not with a credential of your own.`,
    };
  }
  if (rule.allowedPaths.length > 0 && !rule.allowedPaths.some(prefix => input.path.startsWith(prefix))) {
    return { action: 'deny', reason: `cordon: connection "${rule.name}" may not be used for ${input.path}.` };
  }
  if (!input.realSecret) {
    return { action: 'deny', reason: `cordon: connection "${rule.name}" has no credential set on the host.` };
  }
  const value = rule.auth === 'bearer' ? `Bearer ${input.realSecret}` : input.realSecret;
  return { action: 'allow', name: rule.name, header: [rule.auth === 'bearer' ? 'Authorization' : rule.headerName, value] };
}

export interface ConnectionUsage {
  name: string;
  /** Requests that were sent. */
  sent: number;
  /** Requests cordon refused. */
  refused: number;
  /** Each path with how many times it was used, most used first. */
  paths: Array<{ path: string; count: number }>;
  first?: string;
  last?: string;
}

/** Summarise what each connection was used for, from a traffic log. */
export function connectionUsage(entries: TrafficEntry[]): ConnectionUsage[] {
  const usage = new Map<string, ConnectionUsage>();
  for (const entry of entries) {
    if (!entry.connection) continue;
    const current = usage.get(entry.connection) ?? {
      name: entry.connection,
      sent: 0,
      refused: 0,
      paths: [],
    };
    current.first ??= entry.at;
    current.last = entry.at;
    if (entry.refused) current.refused += 1;
    else current.sent += 1;
    const path = current.paths.find(item => item.path === entry.path);
    if (path) path.count += 1;
    else current.paths.push({ path: entry.path, count: 1 });
    usage.set(entry.connection, current);
  }
  return [...usage.values()].map(item => ({ ...item, paths: item.paths.sort((a, b) => b.count - a.count) }));
}

/** The usage as text, one block per connection. */
export function connectionUsageMarkdown(usage: ConnectionUsage[]): string {
  if (usage.length === 0) return 'No connection in the policy was used in this session.\n';
  return usage
    .map(
      item =>
        [
          `${item.name}: ${item.sent} request(s) sent, ${item.refused} refused`,
          item.first ? `  From ${item.first} to ${item.last}` : '',
          ...item.paths.slice(0, 20).map(p => `  ${String(p.count).padStart(4)}  ${p.path}`),
          item.paths.length > 20 ? `  ... and ${item.paths.length - 20} more path(s)` : '',
        ]
          .filter(Boolean)
          .join('\n')
    )
    .join('\n\n');
}

export interface ShadowFinding {
  /** The rule that is not yet enforced. */
  rule: string;
  host: string;
  /** Requests that rule would have refused. */
  count: number;
  paths: string[];
}

/** What rules that are not enforced yet would have refused. */
export function shadowFindings(entries: TrafficEntry[]): ShadowFinding[] {
  const findings = new Map<string, ShadowFinding>();
  for (const entry of entries) {
    if (!entry.shadow) continue;
    const key = `${entry.shadow}:${entry.host}`;
    const finding = findings.get(key) ?? { rule: entry.shadow, host: entry.host, count: 0, paths: [] };
    finding.count += 1;
    if (entry.refused) continue;
    if (!finding.paths.includes(entry.path)) finding.paths.push(entry.path);
    findings.set(key, finding);
  }
  return [...findings.values()];
}

export function shadowFindingsMarkdown(findings: ShadowFinding[]): string {
  if (findings.length === 0) {
    return 'No request in this session would have been refused by a rule that is not enforced yet.\n';
  }
  return findings
    .map(f =>
      [
        `${f.rule} would have refused ${f.count} request(s) to ${f.host}`,
        ...f.paths.slice(0, 10).map(path => `  ${path}`),
        f.paths.length > 10 ? `  ... and ${f.paths.length - 10} more path(s)` : '',
      ]
        .filter(Boolean)
        .join('\n')
    )
    .join('\n\n');
}

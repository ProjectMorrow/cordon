import { describe, expect, it } from 'vitest';
import type { RequestDecision } from '@anthropic-ai/sandbox-runtime';
import {
  ExitLog,
  extractPushedShas,
  makeExitGuard,
  restoreBasicAuth,
  TrafficLog,
  withTrafficLog,
  connectionRules,
  connectionUsage,
  connectionUsageMarkdown,
  shadowFindings,
  shadowFindingsMarkdown,
  decideBinding,
  type ConnectionRule,
} from '../src/exit-guard.js';
import type { IncomingHttpHeaders } from 'node:http';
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

describe('token in a git request', () => {
  it('puts the real token back in place of the placeholder', async () => {
    const fake = 'fake_value_abc';
    const basic = (user: string, password: string) =>
      `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
    expect(restoreBasicAuth(basic('x-access-token', fake), 'real-token')).toBe(
      basic('x-access-token', 'real-token')
    );
    // A request that already carries a real token, or no token, is left alone.
    expect(restoreBasicAuth(basic('x-access-token', 'real-token'), 'real-token')).toBeNull();
    expect(restoreBasicAuth('Bearer fake_value_abc', 'real-token')).toBeNull();
    expect(restoreBasicAuth(null, 'real-token')).toBeNull();

    let substituted = 0;
    const guard = makeExitGuard({
      hosts: [],
      record: async () => null,
      log: () => undefined,
      secretForHost: host => (host === 'github.com' ? 'real-token' : undefined),
      onSubstitute: () => {
        substituted += 1;
      },
    });
    const decision = await guard(
      new Request('https://github.com/acme/app.git/info/refs?service=git-upload-pack', {
        headers: { authorization: basic('x-access-token', fake) },
      })
    );
    expect(decision.action).toBe('allow');
    expect(decision.setHeaders).toEqual([['Authorization', basic('x-access-token', 'real-token')]]);
    expect(substituted).toBe(1);
  });
});

describe('traffic log', () => {
  it('writes down every request and the answer it got', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cordon-traffic-'));
    const log = new TrafficLog(join(dir, 'traffic-log.jsonl'));
    const guarded = withTrafficLog(async (request: Request) => {
      if (request.url.includes('blocked.test')) {
        return { action: 'deny', reason: 'not allowed by cordon' as const };
      }
      return { action: 'allow' as const };
    }, log);
    const allowed = await guarded(
      new Request('https://api.github.com/repos?token=secret', { method: 'GET' })
    );
    expect(allowed.onResponse).toBeTypeOf('function');
    allowed.onResponse?.(200, {} as unknown as IncomingHttpHeaders);
    const refused = await guarded(new Request('https://blocked.test/x', { method: 'POST' }));
    expect(refused.action).toBe('deny');
    const lines = readFileSync(join(dir, 'traffic-log.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    expect(lines[0]).toMatchObject({ method: 'GET', host: 'api.github.com', path: '/repos', status: 200 });
    // The query, which can hold a secret, is not written.
    expect(JSON.stringify(lines)).not.toContain('secret');
    expect(lines[1]).toMatchObject({ host: 'blocked.test', refused: 'not allowed by cordon' });
  });
});

describe('connections held by cordon', () => {
  const rule: ConnectionRule = {
    name: 'github',
    host: 'api.github.com',
    pathPrefix: '',
    auth: 'bearer',
    headerName: 'X-Api-Key',
    allowedPaths: [],
  };

  it('adds the real credential when the agent presents the token for the run', () => {
    const decision = decideBinding({
      rule,
      path: '/user',
      authorization: 'Bearer runtoken',
      customHeader: null,
      runToken: 'runtoken',
      realSecret: 'real-secret',
    });
    expect(decision).toEqual({
      action: 'allow',
      name: 'github',
      header: ['Authorization', 'Bearer real-secret'],
    });
  });

  it('refuses a credential the agent brought itself', () => {
    const decision = decideBinding({
      rule,
      path: '/user',
      authorization: 'Bearer stolen',
      customHeader: null,
      runToken: 'runtoken',
      realSecret: 'real-secret',
    });
    expect(decision?.action).toBe('deny');
  });

  it('refuses a path outside the allowed ones, and a missing credential', () => {
    const limited = { ...rule, allowedPaths: ['/user'] };
    expect(
      decideBinding({ rule: limited, path: '/repos', authorization: null, customHeader: null, runToken: 't', realSecret: 's' })?.action
    ).toBe('deny');
    expect(
      decideBinding({ rule, path: '/user', authorization: null, customHeader: null, runToken: 't', realSecret: undefined })
    ).toMatchObject({ action: 'deny', reason: expect.stringContaining('no credential set') });
  });

  it('builds one rule per host from the policy', () => {
    const rules = connectionRules({
      github: { baseUrl: 'https://api.github.com/api/v4/' },
      githubKeys: { baseUrl: 'https://api.github.com/keys', auth: 'header', headerName: 'X-Key' },
    });
    expect(rules.get('api.github.com')?.map(rule => rule.pathPrefix)).toEqual(['/api/v4', '/keys']);
  });

  it('is applied to real requests by the guard', async () => {
    const guard = makeExitGuard({
      hosts: [],
      record: async () => null,
      log: () => undefined,
      connections: connectionRules({ github: { baseUrl: 'https://api.github.com' } }),
      runToken: 'runtoken',
      secretForHost: () => 'real-secret',
    });
    const ok = await guard(
      new Request('https://api.github.com/user', { headers: { authorization: 'Bearer runtoken' } })
    );
    expect(ok.action).toBe('allow');
    expect(ok.setHeaders).toEqual([['Authorization', 'Bearer real-secret']]);
    const own = await guard(
      new Request('https://api.github.com/user', { headers: { authorization: 'Bearer own-key' } })
    );
    expect(own.action).toBe('deny');
  });
});

describe('approval before a push', () => {
  const body = `001e${'a'.repeat(40)} ${'b'.repeat(40)} refs/heads/main\u0000\n0000`;

  it('refuses the push when the person does not allow it, and records nothing', async () => {
    let recorded = 0;
    const guard = makeExitGuard({
      hosts: ['github.com'],
      record: async () => {
        recorded += 1;
        return null;
      },
      log: () => undefined,
      approvePush: async () => ({ allowed: false, reason: 'A person denied the push.' }),
    });
    const decision = await guard(
      new Request('https://github.com/acme/app.git/git-receive-pack', { method: 'POST', body })
    );
    expect(decision.action).toBe('deny');
    expect(decision.reason).toContain('A person denied the push.');
    expect(recorded).toBe(0);
  });

  it('lets the push through once the person allows it', async () => {
    let recorded = 0;
    const guard = makeExitGuard({
      hosts: ['github.com'],
      record: async () => {
        recorded += 1;
        return null;
      },
      log: () => undefined,
      approvePush: async () => ({ allowed: true, reason: 'approved' }),
    });
    const decision = await guard(
      new Request('https://github.com/acme/app.git/git-receive-pack', { method: 'POST', body })
    );
    expect(decision.action).toBe('allow');
    expect(recorded).toBe(1);
  });
});

describe('what each connection was used for', () => {
  const guard = makeExitGuard({
    hosts: [],
    record: async () => null,
    log: () => undefined,
    connections: connectionRules({ github: { baseUrl: 'https://api.github.com' } }),
    runToken: 'runtoken',
    secretForHost: () => 'real-secret',
  });

  it('names the connection in the log, allowed or refused', async () => {
    const lines: Parameters<TrafficLog['add']>[0][] = [];
    const log: TrafficLog = { add: entry => lines.push(entry) } as TrafficLog;
    const guarded = withTrafficLog(guard, log);
    (await guarded(
      new Request('https://api.github.com/user', { headers: { authorization: 'Bearer runtoken' } })
    )).onResponse?.(200, {});
    await guarded(new Request('https://api.github.com/repos', { headers: { authorization: 'Bearer own' } }));
    (await guarded(new Request('https://example.com/other', { method: 'GET' }))).onResponse?.(200, {});
    expect(lines.map(line => [line.connection, line.refused ? 'refused' : 'sent'])).toEqual([
      ['github', 'sent'],
      ['github', 'refused'],
      [undefined, 'sent'],
    ]);
    const usage = connectionUsage(lines);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ name: 'github', sent: 1, refused: 1 });
    expect(usage[0].paths.map(p => p.path)).toEqual(['/user', '/repos']);
    expect(connectionUsageMarkdown(usage)).toContain('github: 1 request(s) sent, 1 refused');
  });
});

describe('a rule that is not enforced yet', () => {
  const guard = makeExitGuard({
    hosts: [],
    record: async () => null,
    log: () => undefined,
    shadowDeny: ['Pastebin.com'],
  });

  it('lets the request through and writes down what the rule would have refused', async () => {
    const lines: Parameters<TrafficLog['add']>[0][] = [];
    const guarded = withTrafficLog(guard, { add: entry => lines.push(entry) } as TrafficLog);
    (await guarded(new Request('https://pastebin.com/api', { method: 'POST' }))).onResponse?.(200, {});
    (await guarded(new Request('https://example.com/other'))).onResponse?.(200, {});
    expect(lines.map(line => [line.host, line.shadow])).toEqual([
      ['pastebin.com', 'network.deny'],
      ['example.com', undefined],
    ]);
    const findings = shadowFindings(lines);
    expect(findings).toEqual([{ rule: 'network.deny', host: 'pastebin.com', count: 1, paths: ['/api'] }]);
    expect(shadowFindingsMarkdown(findings)).toContain('network.deny would have refused 1 request(s) to pastebin.com');
    expect(shadowFindingsMarkdown([])).toContain('No request');
  });
});

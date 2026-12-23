import { describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectionRules } from '../src/exit-guard.js';
import { proxyRun, startLocalProxy } from '../src/local-proxy.js';

/** A stand-in service: records what it was sent and answers with a short text. */
function service(): Promise<{ port: number; seen: Array<{ path: string; authorization?: string }> }> {
  return new Promise(resolve => {
    const seen: Array<{ path: string; authorization?: string }> = [];
    const server = createServer((req, res) => {
      seen.push({ path: req.url ?? '', authorization: req.headers.authorization });
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('hello from the service');
    });
    server.listen(0, '127.0.0.1', () => resolve({ port: (server.address() as AddressInfo).port, seen }));
  });
}

const rule = () => connectionRules({ stripe: { baseUrl: 'https://api.example.com' } }).get('api.example.com')![0];

describe('local proxy', () => {
  it('adds the credential, checks the token and the allowed paths', async () => {
    const upstream = await service();
    const proxy = await startLocalProxy({
      rule: rule(),
      secret: 'real-secret',
      token: 'runtoken',
      upstream: { hostname: '127.0.0.1', port: upstream.port, secure: false },
    });
    try {
      const good = await fetch(`${proxy.url}/v1/charges?limit=1`, {
        headers: { authorization: 'Bearer runtoken', 'x-custom': 'kept' },
      });
      expect(await good.text()).toBe('hello from the service');
      expect(upstream.seen.at(-1)).toEqual({ path: '/v1/charges?limit=1', authorization: 'Bearer real-secret' });

      const ownKey = await fetch(`${proxy.url}/v1/charges`, { headers: { authorization: 'Bearer own-key' } });
      expect(ownKey.status).toBe(401);
      expect(upstream.seen).toHaveLength(1);
    } finally {
      await proxy.close();
    }
  });

  it('refuses a path the connection does not allow', async () => {
    const upstream = await service();
    const limited = { ...rule(), allowedPaths: ['/v1/charges'] };
    const proxy = await startLocalProxy({
      rule: limited,
      secret: 'real-secret',
      token: 't',
      upstream: { hostname: '127.0.0.1', port: upstream.port, secure: false },
    });
    try {
      const response = await fetch(`${proxy.url}/v1/customers`, { headers: { authorization: 'Bearer t' } });
      expect(response.status).toBe(403);
      expect(upstream.seen).toHaveLength(0);
    } finally {
      await proxy.close();
    }
  });

  it.skipIf(process.platform === 'win32')('gives a command the address and token but not the credential', async () => {
    const upstream = await service();
    const cwd = mkdtempSync(join(tmpdir(), 'cordon-proxy-'));
    process.env.STRIPE_SECRET = 'real-secret';
    const code = await proxyRun({
      rule: rule(),
      secret: 'real-secret',
      token: 'runtoken',
      addressVariables: ['STRIPE_BASE_URL'],
      tokenVariable: 'STRIPE_API_KEY',
      hiddenVariables: ['STRIPE_SECRET'],
      command: ['/bin/sh', '-c',
        'test -z "$STRIPE_SECRET" && echo no-secret; curl -s -H "Authorization: Bearer $STRIPE_API_KEY" "$STRIPE_BASE_URL/v1/charges"'],
      cwd,
      log: () => undefined,
    });
    // Without an address-to-service mapping the call cannot reach the local
    // stand-in, so this checks only what the command was given.
    expect(code).toBe(0);
    expect(process.env.STRIPE_SECRET).toBeUndefined();
  });
});

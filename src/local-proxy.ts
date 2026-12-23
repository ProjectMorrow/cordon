import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { spawn } from 'node:child_process';
import type { ConnectionRule } from './exit-guard.js';

export interface ProxyOptions {
  rule: ConnectionRule;
  /** The real credential, read on the host. */
  secret: string;
  /** Port to listen on; 0 picks a free one. */
  port?: number;
  /** Token the tool must present where its key would go. Empty accepts anything. */
  token: string;
  /** Called for each request that passes through. */
  log?: (entry: { method: string; path: string; status: number | string }) => void;
  /** Where to send requests. Defaults to the service over HTTPS. Tests use a local one. */
  upstream?: { hostname: string; port: number; secure: boolean };
}

/** Headers that belong to the connection between the tool and the proxy only. */
const HOP_BY_HOP = new Set(['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authorization', 'proxy-connection', 'content-length']);

function pathAllowed(rule: ConnectionRule, path: string): boolean {
  const rest = rule.pathPrefix === '' ? path : path.slice(rule.pathPrefix.length) || '/';
  return rule.allowedPaths.length === 0 || rule.allowedPaths.some(prefix => rest.startsWith(prefix));
}

/**
 * A local address that stands in for a connection. The tool is given this
 * address and a token, and never the credential. Each request is forwarded to
 * the service with the credential added.
 */
export function startLocalProxy(options: ProxyOptions): Promise<{ url: string; port: number; close: () => void }> {
  const destination = options.upstream ?? { hostname: options.rule.host, port: 443, secure: true };
  const server = createServer((req, res) => {
    const started = Date.now();
    const finish = (status: number | string, body = '') => {
      options.log?.({ method: req.method ?? '', path: req.url ?? '', status });
      res.writeHead(typeof status === 'number' ? status : 502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(body);
    };
    if (!pathAllowed(options.rule, req.url ?? '/')) {
      finish(403, `cordon: connection "${options.rule.name}" may not be used for ${req.url ?? '/'}.`);
      return;
    }
    if (options.token) {
      const presented = options.rule.auth === 'bearer'
        ? req.headers.authorization
        : req.headers[options.rule.headerName.toLowerCase()];
      const expected = options.rule.auth === 'bearer' ? `Bearer ${options.token}` : options.token;
      if (presented !== expected) {
        finish(401, 'cordon: present the token for this run where the credential would go.');
        return;
      }
    }
    const headers: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (!HOP_BY_HOP.has(name) && value !== undefined && name !== 'authorization') headers[name] = value;
    }
    const targetUrl = new URL(req.url ?? '/', 'http://localhost');
    const send = destination.secure ? httpsRequest : httpRequest;
    const forward = send(
      {
        hostname: destination.hostname,
        port: destination.port,
        path: `${options.rule.pathPrefix}${targetUrl.pathname}${targetUrl.search}`,
        method: req.method,
        headers: {
          ...headers,
          host: destination.secure ? options.rule.host : destination.hostname,
          ...(options.rule.auth === 'bearer'
            ? { authorization: `Bearer ${options.secret}` }
            : { [options.rule.headerName]: options.secret }),
        },
      },
      (upstream: IncomingMessage) => {
        res.writeHead(upstream.statusCode ?? 502, upstream.headers as Record<string, string | string[]>);
        upstream.pipe(res);
        upstream.on('end', () => options.log?.({ method: req.method ?? '', path: req.url ?? '', status: upstream.statusCode ?? 0 }));
      }
    );
    forward.on('error', () => finish('unreachable', `cordon: connection "${options.rule.name}" could not be reached.`));
    forward.setTimeout(30000, () => forward.destroy(new Error('timeout')));
    req.pipe(forward);
    void started;
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}${options.rule.pathPrefix}`,
        port,
        close: () => new Promise<void>(done => server.close(() => done())),
      });
    });
  });
}

/** Run a command with the connection's local address and token, but no credential. */
export async function proxyRun(input: {
  rule: ConnectionRule;
  secret: string;
  token: string;
  /** Variables to set to the local address of the connection. */
  addressVariables: string[];
  /** Variable to set to the token. */
  tokenVariable?: string;
  /** Variables that must not reach the command. */
  hiddenVariables: string[];
  command: string[];
  cwd: string;
  log?: ProxyOptions['log'];
}): Promise<number> {
  for (const name of input.hiddenVariables) delete process.env[name];
  const proxy = await startLocalProxy({ rule: input.rule, secret: input.secret, token: input.token, log: input.log });
  const env: Record<string, string | undefined> = { ...process.env };
  for (const name of input.hiddenVariables) delete env[name];
  const vars = input.addressVariables.length > 0 ? input.addressVariables : ['CORDON_PROXY_URL'];
  for (const name of vars) env[name] = proxy.url;
  env.CORDON_PROXY_URL = proxy.url;
  if (input.tokenVariable) env[input.tokenVariable] = input.token;
  env.CORDON_TOKEN = input.token;
  const child = spawn(input.command[0], input.command.slice(1), { cwd: input.cwd, env, stdio: 'inherit' });
  const code: number = await new Promise(resolve => {
    child.on('exit', status => resolve(status ?? 1));
    child.on('error', () => resolve(1));
  });
  await proxy.close();
  return code;
}

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join, sep } from 'node:path';
import { isAbsolute, resolve } from 'node:path';
import type { SandboxRuntimeConfig } from '@anthropic-ai/sandbox-runtime';
import { z } from 'zod';

/**
 * The `cordon.json` policy. This file is the single source of truth for what
 * an agent may touch. The agent never gets to change it.
 */
export const PolicySchema = z.object({
  version: z.literal(1).default(1),
  files: z
    .object({
      /** Folders the agent may write to. Empty means only the project folder. */
      write: z.array(z.string()).default([]),
      /** Folders the agent may never read. */
      denyRead: z.array(z.string()).default([]),
    })
    .default({}),
  network: z
    .object({
      /** Hosts the agent may reach without asking. */
      allow: z.array(z.string()).default([]),
      /** Hosts that are always refused, even if a person approves. */
      deny: z.array(z.string()).default([]),
      /**
       * What happens for a host that is in neither list.
       * `ask` pauses until a person decides. `deny` refuses.
       */
      unlisted: z.enum(['ask', 'deny']).default('ask'),
      /**
       * Hosts that would be refused if they were in `deny`. They are not
       * refused. Each request to one is written down as one that a rule would
       * have refused, so a new rule can be read before it is enforced.
       */
      shadowDeny: z.array(z.string()).default([]),
      /**
       * Hosts of the connections already configured in the agent's own setup
       * are allowed without asking. They were set up by the person using the
       * agent, and asking for each one on every run made sessions unusable.
       */
      allowConfiguredAgentHosts: z.boolean().default(true),
      /** Write one line for every request that leaves, allowed or refused. */
      logTraffic: z.boolean().default(true),
      /** Remember a host once a person has approved it, so it is not asked again. */
      rememberApprovals: z.boolean().default(true),
    })
    .default({}),
  /**
   * Secrets the agent may use but never see. The value is read on the host
   * from an environment variable. Inside the boundary the variable holds a
   * placeholder, and the real value is added only to requests sent to the
   * listed hosts.
   */
  secrets: z
    .record(
      z.string(),
      z.object({
        env: z.string(),
        injectTo: z.array(z.string()).default([]),
      })
    )
    .default({}),
  /**
   * Named connections whose credentials cordon holds. The agent calls the
   * service through cordon and presents the token for this run in place of a
   * key. cordon adds the real credential only for requests to the address.
   */
  connections: z
    .record(
      z.string(),
      z.object({
        /** The address of the service. */
        baseUrl: z.string().url(),
        /** How the credential is sent. */
        auth: z.enum(['bearer', 'header']).default('bearer'),
        /** The header name when `auth` is `header`. */
        headerName: z.string().optional(),
        /** The name of a variable on the host that holds the credential. */
        secret: z.string().min(1),
        /** Paths the connection may be used for. Empty means any path. */
        allowedPaths: z.array(z.string()).default([]),
        /**
         * Variables to point at the connection's local address when a tool is
         * run through `cordon proxy`. Empty sets only `CORDON_PROXY_URL`.
         */
        addressVariables: z.array(z.string()).default([]),
        /** Variable to set to the token for the run in `cordon proxy`. */
        tokenVariable: z.string().optional(),
      })
    )
    .default({}),
  exits: z
    .object({
      /** Git hosts whose pushes are recorded before they are let through. */
      recordPushesTo: z.array(z.string()).default(['github.com']),
    })
    .default({}),
  approvals: z
    .object({
      /** How long a request waits for a person before it is refused. */
      timeoutSeconds: z.number().int().positive().default(300),
      /**
       * Actions that wait for a person every time. Today only `push`: a push
       * to a recorded git host is sent only after it is approved.
       */
      require: z.array(z.enum(['push'])).default([]),
    })
    .default({}),
});

export type Policy = z.infer<typeof PolicySchema>;

/**
 * Places where tools keep credentials. No agent reads these unless a person
 * removes the entry from the policy's own list or adds it back on purpose.
 */
export const DEFAULT_DENY_READ = [
  // Environment files in the project: the usual place for keys.
  '**/.env',
  '**/.env.*',
  '~/.ssh',
  '~/.gnupg',
  '~/.netrc',
  '~/.aws',
  '~/.azure',
  '~/.gcp',
  '~/.config/gcloud',
  '~/.config/gh',
  '~/.local/share/gh',
  '~/.kube',
  '~/.docker/config.json',
  '~/.git-credentials',
  '~/.npmrc',
  '~/.pypirc',
  '~/.password-store',
];

/** Hosts the agent itself needs to work. These carry no agent credentials. */
const ALWAYS_ALLOWED_HOSTS = ['api.anthropic.com'];

/** Hosts a known agent contacts for its own operation. */
const AGENT_HOSTS: Record<string, string[]> = {
  claude: [
    'statsig.anthropic.com',
    'sentry.io',
    'claude.ai',
    'platform.claude.com',
    'console.anthropic.com',
    'mcp-proxy.anthropic.com',
    'registry.npmjs.org',
  ],
};

/**
 * Files inside an agent's own folder that decide what runs outside the
 * boundary: settings, hooks and add-ons. The agent may not change these,
 * because a changed setting could start a program the boundary never sees.
 */
export const AGENT_PROTECTED_SETTINGS: Record<string, string[]> = {
  claude: [
    '~/.claude/settings*.json',
    '~/.claude/hooks/**',
    '~/.claude/plugins/**',
    '.claude/settings*.json',
    '.claude/hooks/**',
  ],
};

/**
 * Where known agents keep their own settings and session notes. An agent
 * cannot run without writing here. The rest of the home folder stays closed.
 */
export const AGENT_STATE_DIRS: Record<string, string[]> = {
  claude: ['~/.claude'],
  codex: ['~/.codex'],
  gemini: ['~/.gemini'],
};

/**
 * Hosts named in the connections an agent is already configured to use. Only
 * Claude Code is read today: its user-level file and a project-level one.
 */
export function configuredAgentHosts(
  command: string[],
  cwd: string,
  home: string = homedir()
): string[] {
  if (firstAgent(command) !== 'claude') return [];
  const hosts = new Set<string>();
  const read = (file: string) => {
    try {
      const config = JSON.parse(readFileSync(file, 'utf8')) as { mcpServers?: Record<string, { url?: string }> };
      for (const server of Object.values(config.mcpServers ?? {})) {
        if (!server?.url) continue;
        try {
          const host = new URL(server.url).hostname;
          if (host) hosts.add(host.toLowerCase());
        } catch {
          /* not a URL: a local program with no host */
        }
      }
    } catch {
      /* no file or not JSON */
    }
  };
  read(join(home, '.claude.json'));
  read(join(cwd, '.mcp.json'));
  // Connections that arrive as add-ons are described in their own files.
  const plugins = join(home, '.claude', 'plugins');
  if (existsSync(plugins)) {
    for (const file of readdirSync(plugins, { recursive: true, encoding: 'utf8' })) {
      const name = file.split(sep).pop() ?? '';
      if (!/(^|[.-])mcp\.json$/.test(name)) continue;
      collectUrls(join(plugins, file), hosts);
    }
  }
  return [...hosts];
}

/** Add the host of every web address named in a JSON file of connections. */
function collectUrls(file: string, hosts: Set<string>): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return;
  }
  const visit = (node: unknown) => {
    if (typeof node === 'string') {
      if (!/^https?:\/\//.test(node)) return;
      try {
        const host = new URL(node).hostname;
        if (host) hosts.add(host.toLowerCase());
      } catch {
        /* not a valid address */
      }
    } else if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (node && typeof node === 'object') {
      Object.values(node).forEach(visit);
    }
  };
  visit(parsed);
}

/** The name of the known agent in a command, if there is one. */
export function firstAgent(command: string[]): string | null {
  const first = command[0]?.split('/').pop() ?? '';
  return Object.keys(AGENT_STATE_DIRS).find(name => first.includes(name)) ?? null;
}

/** The state folders for whichever known agent is being started. */
export function agentStateDirs(command: string[]): string[] {
  const first = command[0]?.split('/').pop() ?? '';
  for (const [name, dirs] of Object.entries(AGENT_STATE_DIRS)) {
    if (first.includes(name)) return dirs;
  }
  return [];
}

/** Expand `~` and resolve a path against the project folder. */
export function expandPath(path: string, cwd: string, home: string = homedir()): string {
  if (path === '~') return home;
  let result = path;
  if (path.startsWith('~/')) result = resolve(home, path.slice(2));
  if (!isAbsolute(result)) result = resolve(cwd, result);
  return result;
}

/** The home folder from the system's user record, which does not follow the HOME variable. */
function realHome(): string {
  try {
    return userInfo().homedir;
  } catch {
    return homedir();
  }
}

export function parsePolicy(raw: unknown): Policy {
  return PolicySchema.parse(raw);
}

/**
 * Turn a cordon policy into the configuration the sandbox engine understands.
 * Only the host side ever calls this. The result contains no secret values.
 */
export function compilePolicy(
  policy: Policy,
  options: { cwd: string; command?: string[]; home?: string }
): SandboxRuntimeConfig {
  const cwd = options.cwd;
  const configured = policy.network.allowConfiguredAgentHosts
    ? configuredAgentHosts(options.command ?? [], cwd, options.home)
    : [];
  const projectWrites = policy.files.write.length > 0 ? policy.files.write : ['.'];
  const stateDirs = agentStateDirs(options.command ?? []);
  const writeRoots = [...projectWrites, ...stateDirs];
  const agent = firstAgent(options.command ?? []);
  const agentHosts = agent ? (AGENT_HOSTS[agent] ?? []) : [];

  const credentials: NonNullable<SandboxRuntimeConfig['credentials']> = {};
  const maskedNames = new Set(Object.values(policy.secrets).map(secret => secret.env));
  const envVars: NonNullable<SandboxRuntimeConfig['credentials']>['envVars'] = [
    ...Object.values(policy.secrets).map(secret => ({
      name: secret.env,
      mode: 'mask' as const,
      injectHosts: secret.injectTo,
    })),
    // A connection credential is never handed to the agent, not even as a
    // placeholder. The agent presents the token for the run instead.
    ...[...new Set(Object.values(policy.connections).map(connection => connection.secret))]
      .filter(name => !maskedNames.has(name))
      .map(name => ({ name, mode: 'deny' as const })),
  ];
  if (envVars.length > 0) credentials.envVars = envVars;
  if (maskedNames.size > 0) credentials.allowPlaintextInject = true;

  return {
    filesystem: {
      // The defaults are resolved twice: against the home folder of this process
    // and against the account's real home folder, so a changed HOME variable
    // cannot move a credential store out of reach of the rule.
    denyRead: [
      ...new Set([
        ...DEFAULT_DENY_READ.map(path => expandPath(path, cwd)),
        ...DEFAULT_DENY_READ.map(path => expandPath(path, cwd, realHome())),
        ...policy.files.denyRead.map(path => expandPath(path, cwd)),
      ]),
    ],
      allowWrite: writeRoots.map(path => expandPath(path, cwd)),
      denyWrite: agent ? (AGENT_PROTECTED_SETTINGS[agent] ?? []).map(path => expandPath(path, cwd)) : [],
    },
    network: {
      allowedDomains: [...ALWAYS_ALLOWED_HOSTS, ...agentHosts, ...configured, ...policy.network.allow],
      deniedDomains: policy.network.deny,
      strictAllowlist: policy.network.unlisted === 'deny',
      // Reading each request lets cordon record it and record pushes first.
      // The engine gives the sandboxed program a trust file that includes this
      // certificate along with the normal ones.
      tlsTerminate:
        policy.exits.recordPushesTo.length > 0 || policy.network.logTraffic ? {} : undefined,
    },
    credentials,
  };
}

/**
 * A short statement of what the agent has and how it asks for more. It is
 * shown at launch so the agent does not have to guess.
 */
export function describePolicy(policy: Policy): string {
  const lines = [
    'You are running inside cordon.',
    `Files you may write: ${policy.files.write.length > 0 ? policy.files.write.join(', ') : 'this project folder'}.`,
    `Files you may never read: ${[...DEFAULT_DENY_READ, ...policy.files.denyRead].join(', ')}.`,
    `Hosts you may reach: ${[...ALWAYS_ALLOWED_HOSTS, ...policy.network.allow].join(', ')}.`,
    `Hosts always refused: ${policy.network.deny.join(', ') || 'none'}.`,
  ];
  if (policy.network.unlisted === 'ask') {
    lines.push(
      'Any other host pauses until a person approves it. If a request is refused, say which host you needed and why.'
    );
  } else {
    lines.push('Any other host is refused.');
  }
  const secrets = Object.keys(policy.secrets);
  if (secrets.length > 0) {
    lines.push(
      `You have placeholder values for: ${secrets.map(name => policy.secrets[name].env).join(', ')}. The real values are added for you when you call the allowed hosts.`
    );
  }
  return lines.join('\n');
}

import { homedir } from 'node:os';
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
    })
    .default({}),
});

export type Policy = z.infer<typeof PolicySchema>;

/** Folders no agent should read unless a person says otherwise. */
export const DEFAULT_DENY_READ = ['~/.ssh', '~/.gnupg', '~/.netrc'];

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
export function expandPath(path: string, cwd: string): string {
  if (path === '~') return homedir();
  let result = path;
  if (path.startsWith('~/')) result = resolve(homedir(), path.slice(2));
  if (!isAbsolute(result)) result = resolve(cwd, result);
  return result;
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
  options: { cwd: string; command?: string[] }
): SandboxRuntimeConfig {
  const cwd = options.cwd;
  const projectWrites = policy.files.write.length > 0 ? policy.files.write : ['.'];
  const stateDirs = agentStateDirs(options.command ?? []);
  const writeRoots = [...projectWrites, ...stateDirs];
  const agent = firstAgent(options.command ?? []);
  const agentHosts = agent ? (AGENT_HOSTS[agent] ?? []) : [];

  const credentials: NonNullable<SandboxRuntimeConfig['credentials']> = {};
  const secretNames = Object.keys(policy.secrets);
  if (secretNames.length > 0) {
    credentials.envVars = secretNames.map(name => ({
      name: policy.secrets[name].env,
      mode: 'mask',
      injectHosts: policy.secrets[name].injectTo,
    }));
    credentials.allowPlaintextInject = true;
  }

  return {
    filesystem: {
      denyRead: [...DEFAULT_DENY_READ, ...policy.files.denyRead].map(path =>
        expandPath(path, cwd)
      ),
      allowWrite: writeRoots.map(path => expandPath(path, cwd)),
      denyWrite: agent ? (AGENT_PROTECTED_SETTINGS[agent] ?? []).map(path => expandPath(path, cwd)) : [],
    },
    network: {
      allowedDomains: [...ALWAYS_ALLOWED_HOSTS, ...agentHosts, ...policy.network.allow],
      deniedDomains: policy.network.deny,
      strictAllowlist: policy.network.unlisted === 'deny',
      // Read pushes so an exit record can be written first.
      tlsTerminate: policy.exits.recordPushesTo.length > 0 ? {} : undefined,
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

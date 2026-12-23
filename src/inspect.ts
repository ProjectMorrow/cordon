import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SandboxManager } from '@anthropic-ai/sandbox-runtime';
import { compilePolicy, parsePolicy, projectReadRoots, DEFAULT_DENY_READ } from './policy.js';
import { homedir } from 'node:os';

/** Check whether the sandbox engine can run on this machine. */
export function doctor(): { ok: boolean; lines: string[] } {
  const lines: string[] = [];
  const check = SandboxManager.checkDependencies();
  if (check.errors.length === 0) {
    lines.push(`Sandbox engine: ready on ${process.platform}.`);
  } else {
    lines.push(...check.errors.map(error => `Sandbox engine problem: ${error}`));
    lines.push('On Linux, install bubblewrap, socat and ripgrep.');
  }
  for (const warning of check.warnings) lines.push(`Note: ${warning}`);
  return { ok: check.errors.length === 0, lines };
}

/** Say what a policy will do, without starting anything. */
export function inspectPolicy(file: string, cwd: string, command?: string[]): string[] {
  const policy = parsePolicy(JSON.parse(readFileSync(file, 'utf8')));
  compilePolicy(policy, { cwd, policyFile: file });
  const lines: string[] = [`Policy file: ${resolve(file)}`];
  lines.push(
    policy.files.write.length > 0
      ? `May write: ${policy.files.write.join(', ')}`
      : 'May write: this folder only'
  );
  lines.push(
    `May never read: ${[...DEFAULT_DENY_READ, ...policy.files.denyRead].join(', ')}`
  );
  if (policy.files.readScope === 'project') {
    const roots = projectReadRoots(policy, { cwd, command: command ?? [], home: homedir() });
    lines.push('May read: this project and the tools it runs on. The rest of the home folder is hidden:');
    for (const root of roots) lines.push(`  ${root}`);
    lines.push('  (a tool installed elsewhere in the home folder will not start; add its folder to files.read)');
  } else {
    lines.push('May read: anything except the folders above (files.readScope is "anywhere")');
  }
  lines.push('May never change: cordon.json and ~/.cordon');
  lines.push(`May reach without asking: ${policy.network.allow.join(', ') || 'no extra hosts'}`);
  lines.push(
    policy.network.unlisted === 'ask'
      ? 'Other hosts: wait for a person'
      : 'Other hosts: refused'
  );
  const secrets = Object.keys(policy.secrets);
  lines.push(
    secrets.length > 0
      ? `Secrets kept on this machine: ${secrets.map(name => policy.secrets[name].env).join(', ')}`
      : 'Secrets kept on this machine: none'
  );
  const connectionNames = Object.keys(policy.connections);
  lines.push(
    connectionNames.length > 0
      ? `Connections cordon holds the credential for: ${connectionNames.join(', ')}`
      : 'Connections cordon holds the credential for: none'
  );
  lines.push(
    policy.network.shadowDeny.length > 0
      ? `Hosts a rule would refuse, but does not yet: ${policy.network.shadowDeny.join(', ')}`
      : 'Hosts a rule would refuse, but does not yet: none'
  );
  lines.push(
    policy.exits.recordPushesTo.length > 0
      ? `Pushes recorded before leaving: ${policy.exits.recordPushesTo.join(', ')}`
      : 'Pushes recorded before leaving: none'
  );
  const missing = [
    ...Object.values(policy.secrets).map(secret => secret.env),
    ...Object.values(policy.connections).map(connection => connection.secret),
  ].filter((name, index, all) => !process.env[name] && all.indexOf(name) === index);
  for (const name of missing) lines.push(`Not set in this terminal: ${name}`);
  return lines;
}

const EXAMPLE = {
  version: 1,
  files: {
    write: ['./src', './test'],
    denyRead: [],
  },
  network: {
    allow: ['github.com', 'api.github.com', 'registry.npmjs.org'],
    deny: [],
    unlisted: 'ask',
  },
  secrets: {},
  approvals: {
    timeoutSeconds: 300,
  },
};

/** Create a starting policy. Returns false when one already exists. */
export function initPolicy(file: string): boolean {
  if (existsSync(file)) return false;
  writeFileSync(file, `${JSON.stringify(EXAMPLE, null, 2)}\n`, { mode: 0o600 });
  return true;
}

export function inGitRepo(cwd: string): boolean {
  try {
    execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

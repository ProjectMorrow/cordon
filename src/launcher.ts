import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SandboxManager } from '@anthropic-ai/sandbox-runtime';
import { BlockLog } from './block-log.js';
import { compilePolicy, describePolicy, parsePolicy } from './policy.js';
import { RequestStore } from './requests.js';

export interface RunOptions {
  /** The project folder. The policy file is read from here by default. */
  cwd: string;
  /** Path to the policy file. */
  policyFile: string;
  /** The agent command and its arguments. */
  command: string[];
}

/** Quote arguments so the sandbox engine receives them unchanged. */
export function quoteForShell(args: string[]): string {
  return args
    .map(arg => `'${arg.replace(/'/g, `'\\''`)}'`)
    .join(' ');
}

export interface Session {
  /** Folder holding this run's requests and block log, outside the sandbox. */
  dir: string;
}

export function newSessionDir(): string {
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const dir = join(homedir(), '.cordon', 'sessions', id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/**
 * Start a command inside the boundary. Everything the command starts inherits
 * the same limits. The policy is applied by the host, so the command cannot
 * loosen it.
 */
export async function run(options: RunOptions): Promise<{ exitCode: number; session: Session }> {
  const policyText = await import('node:fs/promises')
    .then(fs => fs.readFile(options.policyFile, 'utf8'));
  const policy = parsePolicy(JSON.parse(policyText));
  const engineConfig = compilePolicy(policy, { cwd: options.cwd });

  const sessionDir = newSessionDir();
  const session: Session = { dir: sessionDir };
  const requests = new RequestStore(join(sessionDir, 'requests'));
  const blockLog = new BlockLog(join(sessionDir, 'block-log.jsonl'));
  writeFileSync(
    join(sessionDir, 'policy.json'),
    JSON.stringify(policy, null, 2),
    { mode: 0o600 }
  );

  const context = describePolicy(policy);
  writeFileSync(join(sessionDir, 'context.txt'), context + '\n', { mode: 0o600 });

  // Hosts a person has approved during this run.
  const approved = new Set<string>();

  const dependencies = SandboxManager.checkDependencies();
  if (dependencies.errors.length > 0) {
    throw new Error(
      `The sandbox engine cannot run here: ${dependencies.errors.join('; ')}. ` +
        'On Linux install bubblewrap, socat and ripgrep.'
    );
  }

  await SandboxManager.initialize(engineConfig, async params => {
    const key = `${params.host}:${params.port ?? '*'}`;
    if (approved.has(key)) return true;
    if (policy.network.unlisted === 'deny') {
      return {
        allow: false as const,
        reason: `cordon policy refuses ${params.host}. Ask a person to add it to network.allow.`,
      };
    }
    const request = requests.create({
      kind: 'network',
      target: key,
      reason: 'The agent tried to connect to a host the policy does not list.',
    });
    process.stderr.write(
      `\n[cordon] The agent asked to reach ${params.host}.\n` +
        `          Approve it: cordon approve ${request.id}\n` +
        `          Refuse it: cordon deny ${request.id}\n\n`
    );
    const decision = await requests.waitFor(request.id, policy.approvals.timeoutSeconds);
    if (decision.allowed) {
      approved.add(key);
      return true;
    }
    return { allow: false as const, reason: `cordon: ${decision.reason}` };
  });

  const commandId = randomUUID();
  const wrapped = await SandboxManager.wrapWithSandboxArgv(
    quoteForShell(options.command),
    undefined,
    undefined,
    undefined,
    options.cwd,
    { commandId }
  );

  process.stderr.write(`[cordon] Session folder: ${sessionDir}\n`);
  process.stderr.write(`[cordon] Policy in force:\n${context.replace(/^/gm, '          ')}\n\n`);

  const child = spawn(wrapped.argv[0], wrapped.argv.slice(1), {
    cwd: options.cwd,
    env: {
      ...wrapped.env,
      CORDON: '1',
      CORDON_SESSION_DIR: sessionDir,
      CORDON_CONTEXT: context,
    },
    stdio: 'inherit',
  });

  const exitCode: number = await new Promise(resolve => {
    child.on('exit', code => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });

  for (const violation of SandboxManager.getSandboxViolationStore().getViolations(10000)) {
    blockLog.add(violation.line, violation.command);
  }
  const blocked = SandboxManager.getSandboxViolationStore().getCount();
  const open = requests.list().filter(request => request.status === 'pending');
  for (const request of open) requests.decide(request.id, 'denied');

  process.stderr.write(
    `\n[cordon] The command exited with code ${exitCode}.\n` +
      `[cordon] ${blocked} blocked action(s) were logged. Open requests refused: ${open.length}.\n`
  );
  void SandboxManager.reset();
  return { exitCode, session };
}

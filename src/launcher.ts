import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SandboxManager } from '@anthropic-ai/sandbox-runtime';
import { BlockLog } from './block-log.js';
import {
  compilePolicy,
  configuredAgentHosts,
  describePolicy,
  firstAgent,
  parsePolicy,
} from './policy.js';
import { RememberedHosts } from './remembered.js';
import { RequestStore } from './requests.js';
import { buildExitRecord, commitFactsFor, isGitRepo, writeRecordNote } from './exit-record.js';
import {
  ConnectionRule,
  ExitLog,
  TrafficLog,
  connectionRules,
  makeExitGuard,
  recordIdFor,
  withTrafficLog,
} from './exit-guard.js';
import {
  registerAwsPair,
  registerPlaceholders,
  secretForHost,
  secretNames,
  takeSecrets,
} from './secrets.js';

export interface RunOptions {
  /** Only tests set this. It stands in for the user's home folder. */
  home?: string;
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

export function newSessionDir(home = homedir()): string {
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const dir = join(home, '.cordon', 'sessions', id);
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
  const heldSecrets = takeSecrets(secretNames(policy));
  const engineConfig = compilePolicy(policy, {
    cwd: options.cwd,
    command: options.command,
    home: options.home,
    policyFile: options.policyFile,
  });

  const startedAt = Date.now();
  const sessionDir = newSessionDir(options.home);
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
  const remembered = new RememberedHosts(join(options.home ?? homedir(), '.cordon', 'remembered-hosts.json'));
  const rememberedNow = new Set<string>();

  const exitLog = new ExitLog(join(sessionDir, 'exit-log.jsonl'));
  const writeRecord = async (onlyCommits?: string[]) => {
    const record = buildExitRecord(
      {
        session: sessionDir,
        project: options.cwd,
        agentCommand: options.command.join(' '),
        agent: firstAgent(options.command),
        startedAt,
        blockedActions: SandboxManager.getSandboxViolationStore().getCount(),
        blockedLines: SandboxManager.getSandboxViolationStore()
          .getViolations(10000)
          .map(violation => violation.line),
        id: recordIdFor(sessionDir, onlyCommits ?? []),
      },
      options.home
    );
    if (onlyCommits && onlyCommits.length > 0) {
      // A record for a push lists what was pushed, including commits made
      // before the session started.
      const known = new Set(record.commits.map(commit => commit.sha));
      const earlier = commitFactsFor(options.cwd, onlyCommits.filter(sha => !known.has(sha)));
      record.commits = [
        ...record.commits.filter(commit => onlyCommits.includes(commit.sha)),
        ...earlier.filter(commit => onlyCommits.includes(commit.sha)),
      ];
    }
    const folder = join(sessionDir, 'exit-records');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(join(folder, `${record.id}.json`), JSON.stringify(record, null, 2), {
      mode: 0o600,
    });
    writeRecordNote(options.cwd, record);
    return record;
  };
  const trafficLog = new TrafficLog(join(sessionDir, 'traffic-log.jsonl'));
  const guardOptions: Parameters<typeof makeExitGuard>[0] = {
    hosts: policy.exits.recordPushesTo,
    record: writeRecord,
    log: exit => exitLog.add(exit),
    secretForHost: secretForHost(policy, heldSecrets),
  };
  if (policy.approvals.require.includes('push')) {
    guardOptions.approvePush = async () => {
      const request = requests.create({
        kind: 'push',
        target: 'git push',
        reason: 'The policy says every push waits for a person.',
      });
      process.stderr.write(
        `\n[cordon] The agent wants to push.\n` +
          `          Allow it: cordon approve ${request.id}\n` +
          `          Refuse it: cordon deny ${request.id}\n\n`
      );
      return requests.waitFor(request.id, policy.approvals.timeoutSeconds);
    };
  }
  const runToken = randomUUID().replace(/-/g, '');
  guardOptions.shadowDeny = policy.network.shadowDeny;
  guardOptions.connections = connectionRules(policy.connections);
  guardOptions.runToken = runToken;
  if (Object.keys(policy.connections).length > 0) {
    engineConfig.network.allowedDomains = [
      ...engineConfig.network.allowedDomains,
      ...[...new Set(Object.values(policy.connections).map(connection => {
        try {
          return new URL(connection.baseUrl).hostname;
        } catch {
          return '';
        }
      }).filter(Boolean))],
    ];
    process.stderr.write(
      `[cordon] Connections held by cordon: ${Object.keys(policy.connections).join(', ')}. ` +
        'Use the token in CORDON_TOKEN in place of their credentials.\n'
    );
  }
  if (
    policy.exits.recordPushesTo.length > 0 ||
    policy.network.logTraffic ||
    policy.network.shadowDeny.length > 0 ||
    Object.keys(policy.connections).length > 0
  ) {
    // Every request is read and written down. Pushes are recorded first.
    engineConfig.network.filterRequest = policy.network.logTraffic
      ? withTrafficLog(makeExitGuard(guardOptions), trafficLog)
      : makeExitGuard(guardOptions);
  }

  const configured = policy.network.allowConfiguredAgentHosts
    ? configuredAgentHosts(options.command, options.cwd, options.home)
    : [];
  if (configured.length > 0) {
    process.stderr.write(
      `[cordon] Allowed without asking because your own agent setup names them: ${configured.join(', ')}\n`
    );
  }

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
    const hostKey = params.port === undefined || params.port === 443 ? params.host : key;
    if (policy.network.rememberApprovals && remembered.has(hostKey)) {
      rememberedNow.add(hostKey);
      return true;
    }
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
        `          Refuse it: cordon deny ${request.id}\n` +
        `          Decide all pending: cordon approve --all\n\n`
    );
    const decision = await requests.waitFor(request.id, policy.approvals.timeoutSeconds);
    if (decision.allowed) {
      approved.add(key);
      if (policy.network.rememberApprovals) remembered.add(hostKey);
      return true;
    }
    return { allow: false as const, reason: `cordon: ${decision.reason}` };
  }, true);

  // The real values were taken out of the environment before the engine
  // started, so register their placeholders from memory. The engine would
  // otherwise look for the values in the environment when wrapping.
  const placeholders = registerPlaceholders(
    policy,
    heldSecrets,
    SandboxManager.getSentinelRegistry()
  );
  registerAwsPair(
    policy,
    heldSecrets,
    placeholders,
    SandboxManager.getAwsPairRegistry()
  );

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

  const childEnv: Record<string, string | undefined> = { ...wrapped.env };
  for (const name of secretNames(policy)) delete childEnv[name];
  const child = spawn(wrapped.argv[0], wrapped.argv.slice(1), {
    cwd: options.cwd,
    env: {
      ...childEnv,
      CORDON: '1',
      CORDON_SESSION_DIR: sessionDir,
      CORDON_CONTEXT: context,
      CORDON_TOKEN: runToken,
      ...Object.fromEntries(placeholders),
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

  if (rememberedNow.size > 0) {
    process.stderr.write(
      `[cordon] Allowed because you approved them before: ${[...rememberedNow].join(', ')}.\n` +
        '          To forget one, remove it from ~/.cordon/remembered-hosts.json.\n'
    );
  }
  process.stderr.write(
    `\n[cordon] The command exited with code ${exitCode}.\n` +
      `[cordon] ${blocked} blocked action(s) were logged. Open requests refused: ${open.length}.\n`
  );
  // Build the exit record from what cordon saw itself. The agent is never
  // asked to explain what it did.
  const record = buildExitRecord({
    session: sessionDir,
    project: options.cwd,
    agentCommand: options.command.join(' '),
    agent: firstAgent(options.command),
    startedAt,
    blockedActions: SandboxManager.getSandboxViolationStore().getCount(),
    id: randomUUID(),
  }, options.home);
  writeFileSync(join(sessionDir, 'exit-record.json'), JSON.stringify(record, null, 2), {
    mode: 0o600,
  });
  if (isGitRepo(options.cwd) && record.commits.length > 0) {
    writeRecordNote(options.cwd, record);
    process.stderr.write(
      `[cordon] Exit record ${record.id} covers ${record.commits.length} commit(s). ` +
        `It is in the session folder and noted on each commit.\n`
    );
  }

  void SandboxManager.reset();
  return { exitCode, session };
}

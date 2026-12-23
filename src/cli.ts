#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { compilePolicy, describePolicy, parsePolicy } from './policy.js';
import { run } from './launcher.js';
import { randomUUID } from 'node:crypto';
import { buildSnapshot, snapshotMarkdown } from './snapshot.js';
import {
  connectionRules,
  connectionUsage,
  connectionUsageMarkdown,
  shadowFindings,
  shadowFindingsMarkdown,
  type TrafficEntry,
} from './exit-guard.js';
import { proxyRun } from './local-proxy.js';
import { secretNames, takeSecrets } from './secrets.js';
import { doctor, inGitRepo, initPolicy, inspectPolicy } from './inspect.js';
import { defaultEnvFile, envFileNames, envFileValues } from './env-file.js';
import { RequestStore } from './requests.js';
import { PolicyPins } from './pins.js';
import { attachRecord, canAsk, forPosting, isYes } from './attach.js';
import { createInterface } from 'node:readline/promises';

const sessionsRoot = join(homedir(), '.cordon', 'sessions');

/** The most recently created session folder. */
function sessionDirs(): string[] {
  if (!existsSync(sessionsRoot)) return [];
  return readdirSync(sessionsRoot)
    .map(name => join(sessionsRoot, name))
    .filter(dir => statSync(dir).isDirectory())
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
}

function latestSessionDir(): string | null {
  const dirs = sessionDirs();
  return dirs.length > 0 ? dirs[0] : null;
}

/** The lines of a session's traffic log. */
function readTrafficLog(file: string): TrafficEntry[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line) as TrafficEntry);
}

function loadPolicy(file: string) {
  const text = readFileSync(file, 'utf8');
  return parsePolicy(JSON.parse(text));
}

function usage(): string {
  return `cordon: a boundary for coding agents that the agent cannot change

Usage:
  cordon init
      Create a starting cordon.json in the current folder.
  cordon check [file] [-- <agent command>]
      Check a policy file and show what it allows, including what the agent
      will be able to read.
  cordon doctor
      Check that the sandbox engine can run on this machine.
  cordon run [--policy <file>] [--accept-policy] -- <agent command>
      Start an agent inside the boundary. The policy file defaults to
      cordon.json in the current folder. If the policy changed since its last
      run, the change is shown and you are asked first; --accept-policy
      accepts it without asking (for scripts and CI).
  cordon sessions
      List recent sessions with a one-line summary of each.
  cordon attach <pull request> [session folder]
      Posts the record of a session as a comment on a pull request. Asks first.
  cordon shadow [session folder]
      What rules that are not enforced yet would have refused.
  cordon show [session folder]
  cordon connections [session folder]
      What each connection held by cordon was used for.
      Print a session's exit record: commits, messages and refused actions.
  cordon env names
      List the variables in the project's .env file, by name only.
  cordon env run -- <command>
      Run a command with the project's .env loaded. For you, not for an agent.
  cordon proxy <connection> -- <command>
      Run a command against a connection through a local address. The command
      gets the address and a token, never the credential.
  cordon snapshot [session folder]
      Print one report of a session: what was asked, the commits, the hosts
      contacted, the requests made and the refused actions.
  cordon requests [session folder]
      List requests for extra access. Defaults to the latest session.
  cordon approve <id> | cordon deny <id>
      Decide a request from another terminal.
  cordon approve --all | cordon deny --all
      Decide every pending request of the latest session.

Everything cordon writes goes to ~/.cordon/sessions/.
`;
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const command = argv[0];

  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(usage());
    return command ? 0 : 1;
  }

  if (command === 'run') {
    const separator = argv.indexOf('--');
    const agentCommand = separator >= 0 ? argv.slice(separator + 1) : [];
    if (agentCommand.length === 0) {
      process.stderr.write('Nothing to run. Pass the agent command after "--".\n');
      return 1;
    }
    const own = separator >= 0 ? argv.slice(1, separator) : argv.slice(1);
    let policyFile = join(process.cwd(), 'cordon.json');
    for (let i = 0; i < own.length; i++) {
      if (own[i] === '--policy' && own[i + 1]) policyFile = resolve(own[i + 1]);
    }
    if (!existsSync(policyFile)) {
      process.stderr.write(`No policy file at ${policyFile}.\n`);
      return 1;
    }
    // A policy that changed since its last run is shown before it is used.
    // The agent cannot write the policy or ~/.cordon, so a change here was
    // made outside the boundary; a person decides whether to trust it.
    const pins = new PolicyPins(join(homedir(), '.cordon', 'policy-pins.json'));
    const policyText = readFileSync(policyFile, 'utf8');
    const pin = pins.check(policyFile, policyText);
    if (pin.status === 'changed') {
      process.stderr.write(`[cordon] ${policyFile} changed since it last ran (${pin.previous.at}):\n`);
      for (const line of pin.diff) process.stderr.write(`          ${line}\n`);
      if (!own.includes('--accept-policy')) {
        if (!process.stdin.isTTY) {
          process.stderr.write('[cordon] Not starting. Review the change, then run again with --accept-policy.\n');
          return 1;
        }
        const rl = createInterface({ input: process.stdin, output: process.stderr });
        const answer = (await rl.question('[cordon] Run with the changed policy? [y/N] ')).trim().toLowerCase();
        rl.close();
        if (answer !== 'y' && answer !== 'yes') {
          process.stderr.write('[cordon] Not started.\n');
          return 1;
        }
      }
    }
    if (pin.status !== 'same') pins.save(policyFile, policyText);
    const result = await run({
      cwd: process.cwd(),
      policyFile,
      command: agentCommand,
    });
    // The engine's network helpers can keep the process alive after the
    // command has finished. Leave now that everything is written.
    process.exit(result.exitCode);
  }

  if (command === 'doctor') {
    const result = doctor();
    process.stdout.write(`${result.lines.join('\n')}\n`);
    return result.ok ? 0 : 1;
  }

  if (command === 'init') {
    const created = initPolicy(join(process.cwd(), 'cordon.json'));
    process.stdout.write(
      created ? 'Created cordon.json. Edit it, then run "cordon check".\n' : 'cordon.json already exists. It was left alone.\n'
    );
    if (!inGitRepo(process.cwd())) {
      process.stdout.write('This folder is not a git repository, so pushes will not be recorded.\n');
    }
    return 0;
  }

  if (command === 'check') {
    const dash = argv.indexOf('--');
    const checkCommand = dash >= 0 ? argv.slice(dash + 1) : [];
    const fileArg = argv[1] && argv[1] !== '--' ? argv[1] : undefined;
    const file = fileArg ? resolve(fileArg) : join(process.cwd(), 'cordon.json');
    if (!existsSync(file)) {
      process.stderr.write(`No policy file at ${file}. Run "cordon init" to create one.\n`);
      return 1;
    }
    process.stdout.write(`${inspectPolicy(file, process.cwd(), checkCommand).join('\n')}\n`);
    return 0;
  }

  if (command === 'sessions') {
    const dirs = sessionDirs().slice(0, 20);
    if (dirs.length === 0) {
      process.stdout.write('No sessions yet.\n');
      return 0;
    }
    for (const dir of dirs) {
      const name = dir.split(sep).pop() ?? dir;
      const recordFile = join(dir, 'exit-record.json');
      const record = existsSync(recordFile) ? JSON.parse(readFileSync(recordFile, 'utf8')) : null;
      const summary = record
        ? `${record.commits?.length ?? 0} commit(s), ${record.blockedActions ?? 0} refused`
        : 'no exit record';
      process.stdout.write(`${name}  ${summary}\n`);
    }
    return 0;
  }

  if (command === 'env') {
    const action = argv[1];
    const file = defaultEnvFile(process.cwd());
    if (action === 'names') {
      process.stdout.write(`${envFileNames(file).join('\n') || '(no .env file)'}\n`);
      return 0;
    }
    if (action === 'run') {
      const separator = argv.indexOf('--');
      const commandToRun = separator >= 0 ? argv.slice(separator + 1) : [];
      if (commandToRun.length === 0) {
        process.stderr.write('Usage: cordon env run -- <command>\n');
        return 1;
      }
      // For a program the person starts, not for an agent.
      const { spawn } = await import('node:child_process');
      const child = spawn(commandToRun[0], commandToRun.slice(1), {
        cwd: process.cwd(),
        env: { ...process.env, ...envFileValues(file) },
        stdio: 'inherit',
      });
      const code: number = await new Promise(resolve => {
        child.on('exit', status => resolve(status ?? 1));
        child.on('error', () => resolve(1));
      });
      process.exit(code);
    }
    process.stderr.write('Usage: cordon env names  |  cordon env run -- <command>\n');
    return 1;
  }

  if (command === 'proxy') {
    const name = argv[1];
    const separator = argv.indexOf('--');
    const commandToRun = separator >= 0 ? argv.slice(separator + 1) : [];
    if (!name || commandToRun.length === 0) {
      process.stderr.write('Usage: cordon proxy <connection> -- <command>\n');
      return 1;
    }
    const policyFile = join(process.cwd(), 'cordon.json');
    if (!existsSync(policyFile)) {
      process.stderr.write(`No policy file at ${policyFile}.\n`);
      return 1;
    }
    const policy = parsePolicy(JSON.parse(readFileSync(policyFile, 'utf8')));
    const connection = policy.connections[name];
    if (!connection) {
      process.stderr.write(`No connection named "${name}" in the policy.\n`);
      return 1;
    }
    const rule = connectionRules({ [name]: connection }).get(new URL(connection.baseUrl).hostname.toLowerCase())?.[0];
    if (!rule) {
      process.stderr.write(`The address of "${name}" could not be read.\n`);
      return 1;
    }
    const heldSecrets = takeSecrets(secretNames(policy));
    const secret = heldSecrets.get(connection.secret);
    if (!secret) {
      process.stderr.write(`The variable ${connection.secret} is not set in this terminal.\n`);
      return 1;
    }
    const token = randomUUID().replace(/-/g, '');
    process.stderr.write(
      `[cordon] Running with a local address for "${name}". The command does not receive ${connection.secret}.\n`
    );
    const code = await proxyRun({
      rule,
      secret,
      token,
      addressVariables: connection.addressVariables,
      tokenVariable: connection.tokenVariable,
      hiddenVariables: secretNames(policy),
      command: commandToRun,
      cwd: process.cwd(),
      log: entry => process.stderr.write(`[cordon] ${entry.method} ${entry.path} -> ${entry.status}\n`),
    });
    process.exit(code);
  }

  if (command === 'snapshot') {
    const dir = argv[1] ? resolve(argv[1]) : latestSessionDir();
    if (!dir) {
      process.stdout.write('No sessions yet.\n');
      return 0;
    }
    if (!existsSync(dir)) {
      process.stderr.write(`No session folder at ${dir}.\n`);
      return 1;
    }
    process.stdout.write(snapshotMarkdown(buildSnapshot(dir)));
    return 0;
  }

  if (command === 'connections') {
    const dir = argv[1] ? resolve(argv[1]) : latestSessionDir();
    if (!dir) {
      process.stdout.write('No sessions yet.\n');
      return 0;
    }
    const logFile = join(dir, 'traffic-log.jsonl');
    if (!existsSync(logFile)) {
      process.stdout.write(`No traffic log in ${dir}.\n`);
      return 1;
    }
    const entries = readTrafficLog(logFile);
    process.stdout.write(connectionUsageMarkdown(connectionUsage(entries)));
    return 0;
  }

  if (command === 'shadow') {
    const dir = argv[1] ? resolve(argv[1]) : latestSessionDir();
    if (!dir) {
      process.stdout.write('No sessions yet.\n');
      return 0;
    }
    const logFile = join(dir, 'traffic-log.jsonl');
    if (!existsSync(logFile)) {
      process.stdout.write(`No traffic log in ${dir}.\n`);
      return 1;
    }
    const entries = readTrafficLog(logFile);
    process.stdout.write(shadowFindingsMarkdown(shadowFindings(entries)));
    return 0;
  }

  if (command === 'attach') {
    const pullRequest = argv[1];
    const yes = argv.includes('--yes');
    const positional: string[] = [];
    let repo: string | undefined;
    for (let index = 2; index < argv.length; index += 1) {
      if (argv[index] === '--repo') repo = argv[++index];
      else if (argv[index] !== '--yes') positional.push(argv[index]);
    }
    if (!pullRequest || pullRequest.startsWith('-')) {
      process.stderr.write('Usage: cordon attach <pull request> [session folder] [--repo owner/repository] [--yes]\n');
      return 1;
    }
    const dir = positional.length > 0 ? resolve(positional[0]) : latestSessionDir();
    if (!dir) {
      process.stderr.write('No sessions yet.\n');
      return 1;
    }
    if (!existsSync(dir)) {
      process.stderr.write(`No session folder at ${dir}.\n`);
      return 1;
    }
    const body = forPosting(snapshotMarkdown(buildSnapshot(dir)), homedir());
    process.stdout.write(`${body}\n`);
    if (!yes) {
      if (!canAsk()) {
        process.stderr.write('Not posted. Run this in a terminal, where you can confirm, or pass --yes.\n');
        return 1;
      }
      const answer = await createInterface({ input: process.stdin, output: process.stderr }).question(
        `Post this as a comment on pull request ${pullRequest}? It shows your messages to anyone who can see the pull request. [y/N] `
      );
      if (!isYes(answer)) {
        process.stderr.write('Not posted.\n');
        return 1;
      }
    }
    try {
      const { url } = await attachRecord({ pullRequest, repo, body, cwd: process.cwd() });
      process.stdout.write(url ? `Posted: ${url}\n` : 'Posted.\n');
      return 0;
    } catch (error) {
      process.stderr.write(`Not posted: ${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  }

  if (command === 'show') {
    const dir = argv[1] ? resolve(argv[1]) : latestSessionDir();
    if (!dir) {
      process.stdout.write('No sessions yet.\n');
      return 0;
    }
    const recordFile = join(dir, 'exit-record.json');
    if (!existsSync(recordFile)) {
      process.stdout.write(`No exit record in ${dir}.\n`);
      return 1;
    }
    const record = JSON.parse(readFileSync(recordFile, 'utf8'));
    const lines = [
      `Session:   ${record.session}`,
      `Project:   ${record.project}`,
      `Agent:     ${record.agentCommand}`,
      `Commits:   ${(record.commits ?? []).map((commit: { subject: string }) => commit.subject).join('; ') || 'none'}`,
      `Messages:  ${record.userMessagesSource}`,
      ...(record.userMessages ?? []).map((message: string, index: number) => `  ${index + 1}. ${message.replace(/\s+/g, ' ').slice(0, 200)}`),
      `Refused:   ${record.blockedActions}`,
      ...(record.blockedExamples ?? []).map((line: string) => `  ${line}`),
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
    return 0;
  }

  if (command === 'requests') {
    const dir = argv[1] ? resolve(argv[1]) : latestSessionDir();
    if (!dir) {
      process.stdout.write('No sessions yet.\n');
      return 0;
    }
    const requests = new RequestStore(join(dir, 'requests')).list();
    if (requests.length === 0) {
      process.stdout.write('No requests.\n');
      return 0;
    }
    for (const request of requests) {
      process.stdout.write(
        `${request.id}  ${request.status.padEnd(8)}  ${request.kind}  ${request.target}\n`
      );
    }
    return 0;
  }

  if ((command === 'approve' || command === 'deny') && argv[1] === '--all') {
    const dir = argv[2] ? resolve(argv[2]) : latestSessionDir();
    if (!dir) {
      process.stdout.write('No sessions yet.\n');
      return 0;
    }
    const store = new RequestStore(join(dir, 'requests'));
    const pending = store.list().filter(request => request.status === 'pending');
    for (const request of pending) {
      store.decide(request.id, command === 'approve' ? 'approved' : 'denied');
    }
    process.stdout.write(`${pending.length} request(s) ${command === 'approve' ? 'approved' : 'denied'}.\n`);
    return 0;
  }

  if (command === 'approve' || command === 'deny') {
    const id = argv[1];
    if (!id) {
      process.stderr.write(`Usage: cordon ${command} <id>\n`);
      return 1;
    }
    for (const dir of sessionDirs()) {
      const store = new RequestStore(join(dir, 'requests'));
      if (store.get(id)) {
        store.decide(id, command === 'approve' ? 'approved' : 'denied');
        process.stdout.write(`${id}: ${command === 'approve' ? 'approved' : 'denied'}\n`);
        return 0;
      }
    }
    process.stderr.write(`No request with id ${id}.\n`);
    return 1;
  }

  process.stderr.write(`Unknown command "${command}".\n\n${usage()}`);
  return 1;
}

main()
  .then(code => {
    // The value main returns is the exit status; without this every command,
    // including a failed doctor or a refused run, reported success.
    process.exitCode = code;
  })
  .catch(error => {
    process.stderr.write(`cordon: ${error instanceof Error ? error.message : String(error)}\n`);
    // Leave immediately: the engine's helpers can keep the process alive.
    process.exit(1);
  });

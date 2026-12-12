#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { compilePolicy, describePolicy, parsePolicy } from './policy.js';
import { run } from './launcher.js';
import { RequestStore } from './requests.js';

const sessionsRoot = join(homedir(), '.cordon', 'sessions');

/** The most recently created session folder. */
function latestSessionDir(): string | null {
  if (!existsSync(sessionsRoot)) return null;
  const dirs = readdirSync(sessionsRoot).sort();
  return dirs.length > 0 ? join(sessionsRoot, dirs[dirs.length - 1]) : null;
}

function loadPolicy(file: string) {
  const text = readFileSync(file, 'utf8');
  return parsePolicy(JSON.parse(text));
}

function usage(): string {
  return `cordon: a boundary for coding agents that the agent cannot change

Usage:
  cordon run [--policy <file>] -- <agent command>
      Start an agent inside the boundary. The policy file defaults to
      cordon.json in the current folder.
  cordon check [file]
      Check a policy file and show what it allows.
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
    const result = await run({
      cwd: process.cwd(),
      policyFile,
      command: agentCommand,
    });
    // The engine's network helpers can keep the process alive after the
    // command has finished. Leave now that everything is written.
    process.exit(result.exitCode);
  }

  if (command === 'check') {
    const file = argv[1] ? resolve(argv[1]) : join(process.cwd(), 'cordon.json');
    const policy = loadPolicy(file);
    compilePolicy(policy, { cwd: process.cwd() });
    process.stdout.write(`${describePolicy(policy)}\n`);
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
    const dirs = existsSync(sessionsRoot) ? readdirSync(sessionsRoot).sort() : [];
    for (const name of [...dirs].reverse()) {
      const store = new RequestStore(join(sessionsRoot, name, 'requests'));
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

main().catch(error => {
  process.stderr.write(`cordon: ${error instanceof Error ? error.message : String(error)}\n`);
  // Leave immediately: the engine's helpers can keep the process alive.
  process.exit(1);
});

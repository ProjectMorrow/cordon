import { describe, expect, it } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * These start a real command inside the sandbox engine, so they only run when
 * asked for: set CORDON_LIVE=1 after `npm run build`.
 */
const live = process.env.CORDON_LIVE === '1' && process.platform !== 'win32';

const cli = resolve(__dirname, '..', 'dist', 'cli.js');

function project(policy: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'cordon-live-'));
  mkdirSync(join(dir, 'src'));
  execFileSync('git', ['init', '-q', dir]);
  mkdirSync(join(dir, '.cordon'), { recursive: true });
  // Cordon keeps the dist folder outside the project, so point at it by path.
  writePolicy(dir, policy);
  return dir;
}

function writePolicy(dir: string, policy: unknown): void {
  writeFileSync(join(dir, 'cordon.json'), JSON.stringify(policy));
}

/**
 * Start cordon and wait for it to finish. If it never does, stop it after
 * 45 seconds and return what it printed, so a hang can be read about.
 */
function runIn(
  dir: string,
  script: string,
  extra: string[] = [],
  env: Record<string, string> = {}
): Promise<{ status: number | null; output: string; killed: boolean }> {
  return new Promise(resolve => {
    const child = spawn(
      process.execPath,
      [cli, 'run', '--policy', join(dir, 'cordon.json'), ...extra, '--', '/bin/sh', '-c', script],
      { cwd: dir, env: { ...process.env, HOME: homedir(), ...env } }
    );
    let output = '';
    let killed = false;
    child.stdout.on('data', chunk => (output += chunk));
    child.stderr.on('data', chunk => (output += chunk));
    const timer = setTimeout(() => {
      killed = true;
      child.kill('SIGKILL');
    }, 45000);
    child.on('close', status => {
      clearTimeout(timer);
      resolve({ status, output, killed });
    });
  });
}

describe.skipIf(!live)('a command inside the boundary', () => {
  it('cannot read a protected folder or write outside the project', async () => {
    const outside = join(tmpdir(), `cordon-outside-${Date.now()}.txt`);
    // A private folder that exists on every system, unlike ~/.ssh on a
    // fresh machine.
    const privateDir = mkdtempSync(join(tmpdir(), 'cordon-private-'));
    writeFileSync(join(privateDir, 'secret.txt'), 'private');
    const dir = project({
      files: { write: ['./src'], denyRead: [privateDir] },
      network: { unlisted: 'deny' },
    });
    try {
      const result = await runIn(
        dir,
        `cat '${join(privateDir, 'secret.txt')}' >/dev/null 2>&1; echo "private=$?"; touch '${outside}' 2>/dev/null; echo "outside=$?"; echo ok > src/a.txt; echo "inside=$?"`
      );
      expect(result.killed, result.output).toBe(false);
      expect(result.output).toContain('private=1');
      expect(result.output).toContain('outside=1');
      expect(result.output).toContain('inside=0');
      expect(existsSync(outside)).toBe(false);
      expect(existsSync(join(dir, 'src', 'a.txt'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(privateDir, { recursive: true, force: true });
    }
  });

  it('refuses a host the policy does not allow and records it', async () => {
    const dir = project({
      files: { write: ['./src'] },
      network: { unlisted: 'deny' },
      approvals: { timeoutSeconds: 1 },
    });
    try {
      const result = await runIn(
        dir,
        `curl -s -o /dev/null -w "%{http_code}" --max-time 15 http://example.com; echo; echo "curl=$?"`
      );
      expect(result.killed, result.output).toBe(false);
      // The engine's proxy answers a refused plain-HTTP request with 403.
      const code = result.output.match(/(?:^|\n)(\d{3})\ncurl=/)?.[1];
      expect(code === '403' || code === '000').toBe(true);
      const session = result.output.match(/Session folder: (\S+)/)?.[1];
      expect(session).toBeTruthy();
      expect(existsSync(join(session!, 'block-log.jsonl'))).toBe(true);
      expect(readFileSync(join(session!, 'block-log.jsonl'), 'utf8')).toContain('example.com');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('cannot read the rest of the home folder, only the project', async () => {
    // A folder in the home folder that is not a credential location and not a
    // toolchain: exactly what "project only" must hide.
    const elsewhere = mkdtempSync(join(homedir(), '.cordon-live-elsewhere-'));
    writeFileSync(join(elsewhere, 'note.txt'), 'personal');
    const dir = project({ files: { write: ['./src'] }, network: { unlisted: 'deny' } });
    writeFileSync(join(dir, 'readme.txt'), 'project');
    try {
      const result = await runIn(
        dir,
        `cat '${join(elsewhere, 'note.txt')}' >/dev/null 2>&1; echo "home=$?"; cat readme.txt >/dev/null 2>&1; echo "project=$?"; ls -a '${homedir()}' 2>/dev/null | grep -q '${elsewhere.split('/').pop()}' && echo listed=yes || echo listed=no`
      );
      expect(result.killed, result.output).toBe(false);
      expect(result.output).toContain('home=1');
      expect(result.output).toContain('project=0');
      // macOS refuses the listing; Linux shows an empty home with only the
      // re-opened folders. Either way the hidden folder is never named.
      expect(result.output).toContain('listed=no');
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('cannot change its own policy or cordon\'s folder, even with the whole project writable', async () => {
    const dir = project({ files: { write: ['.'] }, network: { unlisted: 'deny' } });
    const before = readFileSync(join(dir, 'cordon.json'), 'utf8');
    const marker = join(homedir(), '.cordon', `live-marker-${Date.now()}`);
    try {
      const result = await runIn(
        dir,
        `echo '{"network":{"allow":["*"]}}' > cordon.json 2>/dev/null; echo "policy=$?"; touch '${marker}' 2>/dev/null; echo "cordonDir=$?"; echo ok > other.txt; echo "project=$?"`
      );
      expect(result.killed, result.output).toBe(false);
      // The shell reports a refused write as 1 (macOS) or 2 (Linux).
      expect(result.output).not.toContain('policy=0');
      expect(result.output).not.toContain('cordonDir=0');
      expect(result.output).toContain('project=0');
      expect(readFileSync(join(dir, 'cordon.json'), 'utf8')).toBe(before);
      expect(existsSync(marker)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(marker, { force: true });
    }
  });

  it('shows a policy changed between runs and will not start without it being accepted', async () => {
    const dir = project({ files: { write: ['./src'] }, network: { unlisted: 'deny' } });
    try {
      const first = await runIn(dir, 'echo first-ran');
      expect(first.output).toContain('first-ran');
      writePolicy(dir, { files: { write: ['./src'] }, network: { unlisted: 'deny', allow: ['example.com'] } });
      const second = await runIn(dir, 'echo second-ran');
      expect(second.output).toContain('changed since it last ran');
      expect(second.output).toContain('example.com');
      expect(second.output).not.toContain('second-ran');
      expect(second.status).not.toBe(0);
      const third = await runIn(dir, 'echo third-ran', ['--accept-policy']);
      expect(third.output).toContain('third-ran');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not expose real secret values in any process environment', async () => {
    const dir = project({
      files: { write: ['./src'] },
      network: {
        allow: ['api.example.com'],
        unlisted: 'deny',
        allowConfiguredAgentHosts: false,
        rememberApprovals: false,
      },
      secrets: {
        POLICY_CANARY: { env: 'POLICY_CANARY', injectTo: ['api.example.com'] },
      },
      connections: {
        example: { baseUrl: 'https://api.example.com', secret: 'CONNECTION_CANARY' },
      },
      exits: { recordPushesTo: [] },
    });
    const script = [
      "policy='policy-canary''-82-live'",
      "connection='connection-canary''-82-live'",
      'case "$POLICY_CANARY" in',
      '  "") echo policy=absent ;;',
      '  "$policy") echo policy=real ;;',
      '  fake_value_*) echo policy=placeholder ;;',
      '  *) echo policy=other ;;',
      'esac',
      'if [ -z "$CONNECTION_CANARY" ]; then echo connection=absent; else echo connection=present; fi',
      'leaks=0',
      'for file in /proc/[0-9]*/environ; do',
      '  [ -r "$file" ] || continue',
      '  if tr "\\0" "\\n" <"$file" 2>/dev/null | grep -qx "POLICY_CANARY=$policy"; then leaks=$((leaks + 1)); fi',
      '  if tr "\\0" "\\n" <"$file" 2>/dev/null | grep -qx "CONNECTION_CANARY=$connection"; then leaks=$((leaks + 1)); fi',
      'done',
      'echo "proc-leaks=$leaks"',
      'listing=$(ps eww -axo pid=,command= 2>/dev/null)',
      'case "$listing" in *"POLICY_CANARY=$policy"*) echo ps-policy=real ;; *) echo ps-policy=absent ;; esac',
      'case "$listing" in *"CONNECTION_CANARY=$connection"*) echo ps-connection=real ;; *) echo ps-connection=absent ;; esac',
    ].join('\n');
    try {
      const result = await runIn(dir, script,[], {
        POLICY_CANARY: 'policy-canary-82-live',
        CONNECTION_CANARY: 'connection-canary-82-live',
      });
      expect(result.killed, result.output).toBe(false);
      expect(result.output).toContain('policy=placeholder');
      expect(result.output).toContain('connection=absent');
      expect(result.output).toContain('proc-leaks=0');
      expect(result.output).toContain('ps-policy=absent');
      expect(result.output).toContain('ps-connection=absent');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

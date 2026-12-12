import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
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

function runIn(dir: string, script: string) {
  const result = spawnSync(
    process.execPath,
    [cli, 'run', '--policy', join(dir, 'cordon.json'), '--', '/bin/sh', '-c', script],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, HOME: homedir() }, timeout: 60000 }
  );
  return {
    status: result.status,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? String(result.error) : ''}`,
  };
}

describe.skipIf(!live)('a command inside the boundary', () => {
  it('cannot read a protected folder or write outside the project', () => {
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
      const result = runIn(
        dir,
        `cat '${join(privateDir, 'secret.txt')}' >/dev/null 2>&1; echo "private=$?"; touch '${outside}' 2>/dev/null; echo "outside=$?"; echo ok > src/a.txt; echo "inside=$?"`
      );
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

  it('refuses a host the policy does not allow and records it', () => {
    const dir = project({
      files: { write: ['./src'] },
      network: { unlisted: 'deny' },
      approvals: { timeoutSeconds: 1 },
    });
    try {
      const result = runIn(
        dir,
        `curl -s -o /dev/null -w "%{http_code}" --max-time 15 http://example.com; echo; echo "curl=$?"`
      );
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
});

import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface AttachOptions {
  /** The pull request number, or anything `gh pr comment` accepts. */
  pullRequest: string;
  /** `owner/repository`. Left out for the repository of the current folder. */
  repo?: string;
  /** The text to post. */
  body: string;
  cwd: string;
  /** Runs a command. Tests pass their own. */
  run?: (command: string, args: string[], cwd: string) => Promise<string>;
}

function runCommand(command: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (!error) {
        resolve(stdout);
        return;
      }
      // What the tool said comes first; the command line comes last, and
      // carries nothing a person needs.
      const said = (stderr || '').split('\n').map(line => line.trim()).filter(line => line !== '');
      const last = said.at(-1) ?? error.message.split('\n')[0];
      reject(new Error(last));
    });
  });
}

/**
 * The record with the person's home folder written as `~`, so a path in it
 * does not carry their user name into a public comment.
 */
export function forPosting(text: string, home: string): string {
  return home.length > 1 ? text.split(home).join('~') : text;
}

/**
 * Post the record of a session as a comment on a pull request. This is done
 * by the person at the terminal, with their own GitHub login. The text is
 * written to a file that is removed afterwards, and never passed on the
 * command line, where other programs could read it.
 */
export async function attachRecord(options: AttachOptions): Promise<{ url: string }> {
  const run = options.run ?? runCommand;
  const folder = mkdtempSync(join(tmpdir(), 'cordon-attach-'));
  const file = join(folder, 'record.md');
  try {
    writeFileSync(file, options.body, { mode: 0o600 });
    const args = ['pr', 'comment', options.pullRequest, '--body-file', file];
    if (options.repo) args.push('--repo', options.repo);
    const output = (await run('gh', args, options.cwd)).trim();
    const url = output.split('\n').find(line => /^https?:\/\//.test(line)) ?? '';
    return { url };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Whether the terminal can ask a question and read an answer. */
export function canAsk(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

/** Whether an answer is a yes. Anything but a clear yes means no. */
export function isYes(answer: string): boolean {
  return /^y(es)?$/i.test(answer.trim());
}

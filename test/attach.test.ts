import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { attachRecord, forPosting, isYes } from '../src/attach.js';

describe('posting a record on a pull request', () => {
  it('gives the text to gh in a file that is removed afterwards', async () => {
    let seen: { args: string[]; body: string | null } | null = null;
    const { url } = await attachRecord({
      pullRequest: '12',
      repo: 'ProjectMorrow/cordon',
      body: '# cordon session\n\nasked: fix the bug',
      cwd: process.cwd(),
      run: async (_command, args) => {
        const file = args[args.indexOf('--body-file') + 1];
        const { readFileSync } = await import('node:fs');
        seen = { args, body: readFileSync(file, 'utf8') };
        return 'https://github.com/ProjectMorrow/cordon/pull/12#issuecomment-1\n';
      },
    });
    expect(seen?.args).toEqual([
      'pr',
      'comment',
      '12',
      '--body-file',
      seen!.args[4],
      '--repo',
      'ProjectMorrow/cordon',
    ]);
    expect(seen?.body).toBe('# cordon session\n\nasked: fix the bug');
    expect(url).toBe('https://github.com/ProjectMorrow/cordon/pull/12#issuecomment-1');
    expect(existsSync(join(seen!.args[4], '..'))).toBe(false);
  });

  it('removes the file when gh refuses', async () => {
    let file = '';
    await expect(
      attachRecord({
        pullRequest: '12',
        body: 'text',
        cwd: process.cwd(),
        run: async (_command, args) => {
          file = args[args.indexOf('--body-file') + 1];
          throw new Error('gh: not logged in');
        },
      })
    ).rejects.toThrow('gh: not logged in');
    expect(existsSync(file)).toBe(false);
  });

  it('writes the home folder as ~', () => {
    expect(forPosting('Project: /Users/someone/work/app', '/Users/someone')).toBe('Project: ~/work/app');
    expect(forPosting('/private/var/x', '/')).toBe('/private/var/x');
  });

  it('takes only a clear yes as yes', () => {
    expect(isYes('y')).toBe(true);
    expect(isYes('YES')).toBe(true);
    expect(isYes('')).toBe(false);
    expect(isYes('n')).toBe(false);
    expect(isYes('yes, but')).toBe(false);
  });
});

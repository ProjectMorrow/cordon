import { describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import {
  commandInstallRoot,
  compilePolicy,
  describePolicy,
  parsePolicy,
  projectReadRoots,
} from '../src/policy.js';

const cwd = '/work/project';

describe('reads are limited to the project by default', () => {
  it('hides the home folder and re-opens only the project', () => {
    const engine = compilePolicy(parsePolicy({}), { cwd });
    expect(engine.filesystem.denyRead).toContain(homedir());
    expect(engine.filesystem.denyRead).toContain(userInfo().homedir);
    expect(engine.filesystem.allowRead).toContain(resolve(cwd));
  });

  it('keeps the credential locations closed inside re-opened folders', () => {
    const engine = compilePolicy(parsePolicy({ files: { read: ['~'] } }), { cwd });
    // A narrower refusal wins over a wider permission in the engine.
    expect(engine.filesystem.denyRead).toContain(join(homedir(), '.ssh'));
    expect(engine.filesystem.allowRead).toContain(homedir());
  });

  it('keeps cordon\'s own engine readable, wherever cordon is installed', () => {
    const roots = projectReadRoots(parsePolicy({}), { cwd, command: [], home: homedir() });
    expect(roots.some(root => root.endsWith(join('@anthropic-ai', 'sandbox-runtime')))).toBe(true);
  });

  it('re-opens the agent state folder and the files the agent reads to start', () => {
    const engine = compilePolicy(parsePolicy({}), { cwd, command: ['claude'] });
    expect(engine.filesystem.allowRead).toContain(join(homedir(), '.claude'));
    expect(engine.filesystem.allowRead).toContain(join(homedir(), '.claude.json'));
  });

  it('re-opens extra folders the policy lists', () => {
    const engine = compilePolicy(parsePolicy({ files: { read: ['~/work/shared', '../lib'] } }), { cwd });
    expect(engine.filesystem.allowRead).toContain(join(homedir(), 'work/shared'));
    expect(engine.filesystem.allowRead).toContain(resolve(cwd, '../lib'));
  });

  it('re-opens only the toolchain folders that exist', () => {
    const home = mkdtempSync(join(tmpdir(), 'cordon-home-'));
    mkdirSync(join(home, '.cargo'));
    const roots = projectReadRoots(parsePolicy({}), { cwd, command: [], home });
    expect(roots).toContain(join(home, '.cargo'));
    expect(roots).not.toContain(join(home, '.nvm'));
  });

  it('"anywhere" keeps the old behaviour: no home refusal, nothing re-opened', () => {
    const engine = compilePolicy(parsePolicy({ files: { readScope: 'anywhere' } }), { cwd });
    expect(engine.filesystem.denyRead).not.toContain(homedir());
    expect(engine.filesystem.allowRead).toBeUndefined();
    expect(engine.filesystem.denyRead).toContain(join(homedir(), '.ssh'));
  });

  it('tells the agent what it may read', () => {
    expect(describePolicy(parsePolicy({}))).toMatch(/rest of the home folder is hidden/);
    expect(describePolicy(parsePolicy({ files: { readScope: 'anywhere' } }))).toMatch(/anything except/);
  });
});

describe('the agent program stays readable when it lives in the home folder', () => {
  it('finds the top home folder of a command on the PATH, through symlinks', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'cordon-home-')));
    const real = join(home, '.nvm', 'versions', 'node', 'v22', 'lib', 'agent.js');
    mkdirSync(join(real, '..'), { recursive: true });
    writeFileSync(real, '#!/bin/sh\n');
    chmodSync(real, 0o755);
    const bin = join(home, '.nvm', 'versions', 'node', 'v22', 'bin');
    mkdirSync(bin, { recursive: true });
    symlinkSync(real, join(bin, 'fake-agent'));
    expect(commandInstallRoot(['fake-agent'], home, bin)).toBe(join(home, '.nvm'));
  });

  it('opens nothing for a command installed outside the home folder', () => {
    expect(commandInstallRoot(['sh'], '/nonexistent-home', '/bin:/usr/bin')).toBeNull();
    expect(commandInstallRoot(['no-such-command-xyz'], homedir(), '/bin')).toBeNull();
  });
});

describe('the policy guards itself', () => {
  it('never lets the agent write the policy file, the project policy or ~/.cordon', () => {
    const engine = compilePolicy(parsePolicy({}), { cwd, policyFile: '/elsewhere/strict.json' });
    expect(engine.filesystem.denyWrite).toContain(resolve('/elsewhere/strict.json'));
    expect(engine.filesystem.denyWrite).toContain(resolve(cwd, 'cordon.json'));
    expect(engine.filesystem.denyWrite).toContain(join(homedir(), '.cordon'));
    expect(engine.filesystem.denyWrite).toContain(join(userInfo().homedir, '.cordon'));
  });

  it('protects the policy even when the whole project is writable', () => {
    const engine = compilePolicy(parsePolicy({ files: { write: ['.'] } }), { cwd });
    expect(engine.filesystem.allowWrite).toContain(resolve(cwd));
    expect(engine.filesystem.denyWrite).toContain(resolve(cwd, 'cordon.json'));
  });

  it('protects the project tool-server list, whose hosts are allowed without asking', () => {
    const engine = compilePolicy(parsePolicy({}), { cwd, command: ['claude'] });
    expect(engine.filesystem.denyWrite).toContain(resolve(cwd, '.mcp.json'));
  });
});

import { describe, expect, it } from 'vitest';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { agentStateDirs, compilePolicy, describePolicy, parsePolicy } from '../src/policy.js';

const cwd = '/work/project';

describe('cordon policy', () => {
  it('applies safe defaults to an empty policy', () => {
    const policy = parsePolicy({});
    const engine = compilePolicy(policy, { cwd });
    expect(engine.filesystem.allowWrite).toEqual([resolve(cwd)]);
    expect(engine.filesystem.denyRead).toContain(resolve(homedir(), '.ssh'));
    // Nothing may reach a host that is not listed.
    expect(engine.network.strictAllowlist).toBe(false);
    expect(engine.network.allowedDomains).toContain('api.anthropic.com');
  });

  it('refuses unlisted hosts when told to', () => {
    const engine = compilePolicy(parsePolicy({ network: { unlisted: 'deny' } }), { cwd });
    expect(engine.network.strictAllowlist).toBe(true);
  });

  it('turns secrets into placeholders with host restrictions', () => {
    const policy = parsePolicy({
      secrets: { GITHUB_TOKEN: { env: 'GITHUB_TOKEN', injectTo: ['api.github.com'] } },
    });
    const engine = compilePolicy(policy, { cwd });
    expect(engine.credentials?.envVars).toEqual([
      { name: 'GITHUB_TOKEN', mode: 'mask', injectHosts: ['api.github.com'] },
    ]);
    // The compiled configuration never carries a secret value.
    expect(JSON.stringify(engine)).not.toContain('ghp_');
  });

  it('expands paths relative to the project folder', () => {
    const engine = compilePolicy(parsePolicy({ files: { write: ['./src'] } }), { cwd });
    expect(engine.filesystem.allowWrite).toEqual([resolve(cwd, 'src')]);
  });

  it('opens only the state folder of the agent being started', () => {
    expect(agentStateDirs(['claude'])).toEqual(['~/.claude']);
    expect(agentStateDirs(['/usr/local/bin/codex', 'exec'])).toEqual(['~/.codex']);
    expect(agentStateDirs(['sh', '-c'])).toEqual([]);
    const engine = compilePolicy(parsePolicy({}), { cwd, command: ['claude'] });
    expect(engine.filesystem.allowWrite).toContain(resolve(homedir(), '.claude'));
    // Settings, hooks and add-ons decide what runs outside the boundary.
    expect(engine.filesystem.denyWrite).toContain(resolve(homedir(), '.claude/settings*.json'));
    expect(engine.filesystem.denyWrite).toContain(resolve(cwd, '.claude/settings*.json'));
    expect(compilePolicy(parsePolicy({}), { cwd }).filesystem.denyWrite).toEqual([]);
  });

  it('describes the boundary to the agent', () => {
    const text = describePolicy(parsePolicy({ network: { allow: ['api.github.com'] } }));
    expect(text).toContain('api.github.com');
    expect(text).toContain('cordon');
  });
});

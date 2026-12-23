import { describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  agentStateDirs,
  compilePolicy,
  configuredAgentHosts,
  describePolicy,
  parsePolicy,
} from '../src/policy.js';

const cwd = '/work/project';

describe('cordon policy', () => {
  it('applies safe defaults to an empty policy', () => {
    const policy = parsePolicy({});
    const engine = compilePolicy(policy, { cwd });
    expect(engine.filesystem.allowWrite).toEqual([resolve(cwd)]);
    expect(engine.filesystem.denyRead).toContain(resolve(homedir(), '.ssh'));
    // Every common place that holds a credential is closed by default.
    for (const place of ['.aws', '.azure', '.config/gh', '.kube', '.docker/config.json', '.git-credentials']) {
      expect(engine.filesystem.denyRead).toContain(resolve(homedir(), place));
    }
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

  it('keeps connection credentials out of the agent environment', () => {
    const policy = parsePolicy({
      secrets: { GITHUB: { env: 'GITHUB_TOKEN', injectTo: ['api.github.com'] } },
      connections: {
        github: { baseUrl: 'https://api.github.com', secret: 'GITHUB_TOKEN' },
        stripe: { baseUrl: 'https://api.stripe.com', secret: 'STRIPE_SECRET' },
      },
    });
    const engine = compilePolicy(policy, { cwd });

    expect(engine.credentials?.envVars).toEqual([
      { name: 'GITHUB_TOKEN', mode: 'mask', injectHosts: ['api.github.com'] },
      { name: 'STRIPE_SECRET', mode: 'deny' },
    ]);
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
    // With no known agent there are no agent settings to protect.
    expect(
      compilePolicy(parsePolicy({}), { cwd }).filesystem.denyWrite.filter(path => path.includes('.claude'))
    ).toEqual([]);
  });

  it('allows the hosts the agent is already set up to use', () => {
    const home = mkdtempSync(join(tmpdir(), 'cordon-home-'));
    writeFileSync(
      join(home, '.claude.json'),
      JSON.stringify({
        mcpServers: {
          figma: { url: 'https://mcp.figma.com/mcp' },
          local: { command: 'npx', args: ['server'] },
        },
      })
    );
    expect(configuredAgentHosts(['claude'], cwd, home)).toEqual(['mcp.figma.com']);
    expect(configuredAgentHosts(['sh'], cwd, home)).toEqual([]);
    const withIt = compilePolicy(parsePolicy({}), { cwd, command: ['claude'], home });
    expect(withIt.network.allowedDomains).toContain('mcp.figma.com');
    const withoutIt = compilePolicy(
      parsePolicy({ network: { allowConfiguredAgentHosts: false } }),
      { cwd, command: ['claude'], home }
    );
    expect(withoutIt.network.allowedDomains).not.toContain('mcp.figma.com');
  });

  it('describes the boundary to the agent', () => {
    const text = describePolicy(parsePolicy({ network: { allow: ['api.github.com'] } }));
    expect(text).toContain('api.github.com');
    expect(text).toContain('cordon');
  });
});

describe('credential stores stay closed', () => {
  it('protects the real home folder and whatever folder the environment calls home', () => {
    // Windows reads the home folder from USERPROFILE; other systems from HOME.
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
    const other = mkdtempSync(join(tmpdir(), 'cordon-home-'));
    process.env.HOME = other;
    process.env.USERPROFILE = other;
    let engine: ReturnType<typeof compilePolicy>;
    let envHome: string;
    try {
      envHome = homedir();
      engine = compilePolicy(parsePolicy({}), { cwd });
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    const list = engine.filesystem.denyRead.map(path => path.toLowerCase());
    expect(list).toContain(join(userInfo().homedir, '.ssh').toLowerCase());
    expect(list).toContain(join(envHome, '.ssh').toLowerCase());
  });
});

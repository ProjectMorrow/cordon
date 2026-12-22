import { describe, expect, it } from 'vitest';
import { parsePolicy } from '../src/policy.js';
import {
  registerAwsPair,
  registerPlaceholders,
  secretForHost,
  secretNames,
  takeSecrets,
} from '../src/secrets.js';

describe('secrets held by cordon', () => {
  it('reads each named value once and removes it from the environment', () => {
    const env = {
      POLICY_TOKEN: 'policy-canary',
      CONNECTION_TOKEN: 'connection-canary',
      OTHER: 'kept',
    };

    const held = takeSecrets(
      ['POLICY_TOKEN', 'CONNECTION_TOKEN', 'POLICY_TOKEN', 'MISSING_TOKEN'],
      env
    );

    expect(held).toEqual(
      new Map([
        ['POLICY_TOKEN', 'policy-canary'],
        ['CONNECTION_TOKEN', 'connection-canary'],
      ])
    );
    expect(env).toEqual({ OTHER: 'kept' });
  });

  it('names policy and connection secrets once', () => {
    const policy = parsePolicy({
      secrets: {
        GITHUB: { env: 'GITHUB_TOKEN', injectTo: ['api.github.com'] },
        GITHUB_AGAIN: { env: 'GITHUB_TOKEN', injectTo: ['github.com'] },
      },
      connections: {
        github: { baseUrl: 'https://api.github.com', secret: 'GITHUB_TOKEN' },
        stripe: { baseUrl: 'https://api.stripe.com', secret: 'STRIPE_SECRET' },
      },
    });

    expect(secretNames(policy)).toEqual(['GITHUB_TOKEN', 'STRIPE_SECRET']);
  });

  it('gives a held secret only to its named host', () => {
    const policy = parsePolicy({
      secrets: {
        GITHUB: { env: 'GITHUB_TOKEN', injectTo: ['github.com'] },
      },
      connections: {
        stripe: { baseUrl: 'https://api.stripe.com', secret: 'STRIPE_SECRET' },
      },
    });
    const held = new Map([
      ['GITHUB_TOKEN', 'github-canary'],
      ['STRIPE_SECRET', 'stripe-canary'],
    ]);
    const lookup = secretForHost(policy, held);

    expect(lookup('github.com')).toBe('github-canary');
    expect(lookup('api.stripe.com')).toBe('stripe-canary');
    expect(lookup('example.com')).toBeUndefined();
  });

  it('does not choose between two policy secrets for one host', () => {
    const policy = parsePolicy({
      secrets: {
        FIRST: { env: 'FIRST_TOKEN', injectTo: ['api.example.com'] },
        SECOND: { env: 'SECOND_TOKEN', injectTo: ['api.example.com'] },
      },
    });
    const lookup = secretForHost(
      policy,
      new Map([
        ['FIRST_TOKEN', 'first-canary'],
        ['SECOND_TOKEN', 'second-canary'],
      ])
    );

    expect(lookup('api.example.com')).toBeUndefined();
  });

  it('registers one placeholder per variable with every named host', () => {
    const policy = parsePolicy({
      secrets: {
        GITHUB: { env: 'GITHUB_TOKEN', injectTo: ['api.github.com'] },
        GITHUB_AGAIN: { env: 'GITHUB_TOKEN', injectTo: ['github.com', 'api.github.com'] },
        MISSING: { env: 'MISSING_TOKEN', injectTo: ['example.com'] },
      },
    });
    const registrations: Array<[string, string, readonly string[]]> = [];
    const registry = {
      register(name: string, realValue: string, injectHosts: readonly string[]) {
        registrations.push([name, realValue, injectHosts]);
        return `fake_value_${name.toLowerCase()}`;
      },
    };

    const placeholders = registerPlaceholders(
      policy,
      new Map([['GITHUB_TOKEN', 'github-canary']]),
      registry
    );

    expect(registrations).toEqual([
      ['GITHUB_TOKEN', 'github-canary', ['api.github.com', 'github.com']],
    ]);
    expect(placeholders).toEqual(new Map([['GITHUB_TOKEN', 'fake_value_github_token']]));
  });

  it('keeps the conventional AWS variables linked as one credential pair', () => {
    const policy = parsePolicy({
      secrets: {
        ACCESS: { env: 'AWS_ACCESS_KEY_ID', injectTo: ['*.amazonaws.com'] },
        SECRET: { env: 'AWS_SECRET_ACCESS_KEY', injectTo: ['*.amazonaws.com'] },
        SESSION: { env: 'AWS_SESSION_TOKEN', injectTo: ['*.amazonaws.com'] },
      },
    });
    const pairs: unknown[] = [];
    const registry = { register: (pair: unknown) => pairs.push(pair) };

    registerAwsPair(
      policy,
      new Map([
        ['AWS_ACCESS_KEY_ID', 'access-canary'],
        ['AWS_SECRET_ACCESS_KEY', 'secret-canary'],
        ['AWS_SESSION_TOKEN', 'session-canary'],
      ]),
      new Map([
        ['AWS_ACCESS_KEY_ID', 'fake_value_access'],
        ['AWS_SECRET_ACCESS_KEY', 'fake_value_secret'],
        ['AWS_SESSION_TOKEN', 'fake_value_session'],
      ]),
      registry
    );

    expect(pairs).toEqual([
      {
        accessKeyIdSentinel: 'fake_value_access',
        realAccessKeyId: 'access-canary',
        realSecretAccessKey: 'secret-canary',
        realSessionToken: 'session-canary',
        injectHosts: ['*.amazonaws.com'],
      },
    ]);
  });
});

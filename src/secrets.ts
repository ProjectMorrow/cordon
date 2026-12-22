import { connectionRules } from './exit-guard.js';
import type { Policy } from './policy.js';

/** The part of the sandbox engine's placeholder registry cordon uses. */
export interface PlaceholderRegistry {
  register(name: string, realValue: string, injectHosts: readonly string[]): string;
}

/** The part of the sandbox engine's AWS credential-pair registry cordon uses. */
export interface AwsPairRegistry {
  register(pair: {
    accessKeyIdSentinel: string;
    realAccessKeyId: string;
    realSecretAccessKey: string;
    realSessionToken?: string;
    injectHosts: readonly string[];
  }): void;
}

/** Every environment variable whose value cordon holds for a policy. */
export function secretNames(policy: Policy): string[] {
  return [
    ...new Set([
      ...Object.values(policy.secrets).map(secret => secret.env),
      ...Object.values(policy.connections).map(connection => connection.secret),
    ]),
  ];
}

/**
 * Read the named values into memory and remove them from the environment.
 * This happens before cordon starts the sandbox engine, a helper, or the
 * agent, so none of those processes inherits a real value.
 */
export function takeSecrets(
  names: Iterable<string>,
  env: Record<string, string | undefined> = process.env
): Map<string, string> {
  const held = new Map<string, string>();
  for (const name of new Set(names)) {
    const value = env[name];
    if (value !== undefined) held.set(name, value);
    delete env[name];
  }
  return held;
}

/** The held value that may be added to a request for `host`, if there is one. */
export function secretForHost(
  policy: Policy,
  held: ReadonlyMap<string, string>
): (host: string) => string | undefined {
  const rules = connectionRules(policy.connections);
  return host => {
    // A connection's credential comes first: it is the one cordon holds.
    const rule = (rules.get(host) ?? [])[0];
    if (rule) return held.get(policy.connections[rule.name].secret) || undefined;
    // Only when exactly one secret in the policy is allowed for this host.
    const matching = Object.values(policy.secrets).filter(secret =>
      secret.injectTo.some(allowed => allowed.toLowerCase() === host)
    );
    if (matching.length !== 1) return undefined;
    return held.get(matching[0].env) || undefined;
  };
}

/**
 * Register a placeholder for each held policy secret. The engine swaps it
 * back to the real value only on requests to the hosts named in the policy.
 */
export function registerPlaceholders(
  policy: Policy,
  held: ReadonlyMap<string, string>,
  registry: PlaceholderRegistry
): Map<string, string> {
  const hostsByName = new Map<string, string[]>();
  for (const secret of Object.values(policy.secrets)) {
    const hosts = hostsByName.get(secret.env) ?? [];
    for (const host of secret.injectTo) {
      if (!hosts.includes(host)) hosts.push(host);
    }
    hostsByName.set(secret.env, hosts);
  }

  const placeholders = new Map<string, string>();
  for (const [name, hosts] of hostsByName) {
    const real = held.get(name);
    if (real === undefined) continue;
    placeholders.set(name, registry.register(name, real, hosts));
  }
  return placeholders;
}

/**
 * Keep the engine's AWS SigV4 re-signing working when the conventional AWS
 * variables are policy secrets. Their placeholders are registered above, but
 * the engine also needs them linked as one credential pair.
 */
export function registerAwsPair(
  policy: Policy,
  held: ReadonlyMap<string, string>,
  placeholders: ReadonlyMap<string, string>,
  registry: AwsPairRegistry
): void {
  const accessKey = Object.values(policy.secrets).find(
    secret => secret.env === 'AWS_ACCESS_KEY_ID'
  );
  const secretKey = Object.values(policy.secrets).find(
    secret => secret.env === 'AWS_SECRET_ACCESS_KEY'
  );
  const accessKeyPlaceholder = placeholders.get('AWS_ACCESS_KEY_ID');
  const realAccessKey = held.get('AWS_ACCESS_KEY_ID');
  const realSecretKey = held.get('AWS_SECRET_ACCESS_KEY');
  if (
    !accessKey ||
    !secretKey ||
    accessKeyPlaceholder === undefined ||
    realAccessKey === undefined ||
    realSecretKey === undefined
  ) {
    return;
  }

  const sessionToken = Object.values(policy.secrets).some(
    secret => secret.env === 'AWS_SESSION_TOKEN'
  )
    ? held.get('AWS_SESSION_TOKEN')
    : undefined;
  registry.register({
    accessKeyIdSentinel: accessKeyPlaceholder,
    realAccessKeyId: realAccessKey,
    realSecretAccessKey: realSecretKey,
    ...(sessionToken !== undefined && placeholders.has('AWS_SESSION_TOKEN')
      ? { realSessionToken: sessionToken }
      : {}),
    injectHosts: accessKey.injectTo,
  });
}

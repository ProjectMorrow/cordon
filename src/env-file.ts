import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Names of the variables in an environment file, in order, with no values. */
export function envFileNames(file: string): string[] {
  if (!existsSync(file)) return [];
  const names: string[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (match && !names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

/**
 * The variables in an environment file. Only for a program started by the
 * person at the terminal, never for an agent: the agent is kept away from the
 * file by the sandbox.
 */
export function envFileValues(file: string): Record<string, string> {
  const values: Record<string, string> = {};
  if (!existsSync(file)) return values;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    let value = match[2];
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length > 1) ||
      (value.startsWith("'") && value.endsWith("'") && value.length > 1)
    ) {
      value = value.slice(1, -1);
    } else {
      const comment = value.indexOf(' #');
      if (comment >= 0) value = value.slice(0, comment).trim();
    }
    values[match[1]] = value;
  }
  return values;
}

/** The default environment file for a project. */
export function defaultEnvFile(cwd: string): string {
  return join(cwd, '.env');
}

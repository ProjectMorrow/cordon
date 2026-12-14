import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * The policy each project last ran with, kept in ~/.cordon/policy-pins.json.
 *
 * The agent cannot write to ~/.cordon or to the policy file, so a change found
 * here was made outside the boundary: by a person, or by something else that
 * should be looked at before it is trusted. Either way the person sees what
 * changed and decides.
 */
export interface Pin {
  sha256: string;
  text: string;
  at: string;
}

export type PinCheck =
  | { status: 'first' }
  | { status: 'same' }
  | { status: 'changed'; previous: Pin; diff: string[] };

export function fingerprint(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export class PolicyPins {
  constructor(private readonly file: string) {}

  private load(): Record<string, Pin> {
    if (!existsSync(this.file)) return {};
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, Pin>;
    } catch {
      return {};
    }
  }

  check(policyFile: string, text: string): PinCheck {
    const previous = this.load()[resolve(policyFile)];
    if (!previous) return { status: 'first' };
    if (previous.sha256 === fingerprint(text)) return { status: 'same' };
    return { status: 'changed', previous, diff: lineDiff(previous.text, text) };
  }

  save(policyFile: string, text: string): void {
    const pins = this.load();
    pins[resolve(policyFile)] = { sha256: fingerprint(text), text, at: new Date().toISOString() };
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(this.file, `${JSON.stringify(pins, null, 2)}\n`, { mode: 0o600 });
  }
}

/**
 * Lines removed (`- `) and added (`+ `) between two texts, in order. A plain
 * longest-common-subsequence diff: policy files are short, so its cost does
 * not matter, and unchanged lines are left out so the change stands out.
 */
export function lineDiff(before: string, after: string): string[] {
  const a = before.split('\n');
  const b = after.split('\n');
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      out.push(`- ${a[i++]}`);
    } else {
      out.push(`+ ${b[j++]}`);
    }
  }
  while (i < a.length) out.push(`- ${a[i++]}`);
  while (j < b.length) out.push(`+ ${b[j++]}`);
  return out;
}

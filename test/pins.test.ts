import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lineDiff, PolicyPins } from '../src/pins.js';

describe('policy pins', () => {
  const store = () => new PolicyPins(join(mkdtempSync(join(tmpdir(), 'cordon-pins-')), 'pins.json'));

  it('is "first" for a policy never run, then "same" once saved', () => {
    const pins = store();
    expect(pins.check('/p/cordon.json', '{}').status).toBe('first');
    pins.save('/p/cordon.json', '{}');
    expect(pins.check('/p/cordon.json', '{}').status).toBe('same');
  });

  it('shows exactly what changed', () => {
    const pins = store();
    const before = '{\n  "network": {\n    "allow": ["api.github.com"]\n  }\n}';
    const after = '{\n  "network": {\n    "allow": ["*"]\n  }\n}';
    pins.save('/p/cordon.json', before);
    const check = pins.check('/p/cordon.json', after);
    expect(check.status).toBe('changed');
    if (check.status !== 'changed') return;
    expect(check.diff).toEqual(['-     "allow": ["api.github.com"]', '+     "allow": ["*"]']);
  });

  it('keeps one pin per policy file', () => {
    const pins = store();
    pins.save('/a/cordon.json', 'A');
    pins.save('/b/cordon.json', 'B');
    expect(pins.check('/a/cordon.json', 'A').status).toBe('same');
    expect(pins.check('/b/cordon.json', 'A').status).toBe('changed');
  });

  it('diffs added and removed lines at the ends', () => {
    expect(lineDiff('a\nb', 'a\nb\nc')).toEqual(['+ c']);
    expect(lineDiff('a\nb\nc', 'b\nc')).toEqual(['- a']);
  });
});

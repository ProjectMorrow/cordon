import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_DENY_READ } from '../src/policy.js';
import { envFileNames, envFileValues } from '../src/env-file.js';

describe('environment files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cordon-env-'));
  const file = join(dir, '.env');

  it('lists names only', () => {
    writeFileSync(file, 'STRIPE_KEY=sk_live_abc\nexport OPENAI_KEY="sk-x"\n# COMMENT=x\nPORT=3000\n');
    expect(envFileNames(file)).toEqual(['STRIPE_KEY', 'OPENAI_KEY', 'PORT']);
  });

  it('reads values for the person at the terminal, without quotes', () => {
    expect(envFileValues(file)).toEqual({ STRIPE_KEY: 'sk_live_abc', OPENAI_KEY: 'sk-x', PORT: '3000' });
    expect(envFileValues(join(dir, 'missing.env'))).toEqual({});
  });

  it('is closed to the agent by default', () => {
    expect(DEFAULT_DENY_READ).toContain('**/.env');
    expect(DEFAULT_DENY_READ).toContain('**/.env.*');
  });
});

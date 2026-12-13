import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { initPolicy } from '../src/inspect.js';

interface JsonSchema {
  type?: string;
  const?: unknown;
  enum?: unknown[];
  minimum?: number;
  required?: string[];
  properties?: Record<string, JsonSchema>;
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
}

function validateAgainstSchema(value: unknown, schema: JsonSchema, path = '$'): string[] {
  const errors: string[] = [];

  if (schema.const !== undefined && value !== schema.const) {
    errors.push(`${path}: expected ${JSON.stringify(schema.const)}`);
  }
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    errors.push(`${path}: expected one of ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}`);
  }

  if (schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      errors.push(`${path}: expected integer`);
      return errors;
    }
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: expected >= ${schema.minimum}`);
    }
  } else if (schema.type === 'string' && typeof value !== 'string') {
    errors.push(`${path}: expected string`);
  } else if (schema.type === 'boolean' && typeof value !== 'boolean') {
    errors.push(`${path}: expected boolean`);
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) {
      errors.push(`${path}: expected array`);
      return errors;
    }
    if (schema.items) {
      value.forEach((item, index) => {
        errors.push(...validateAgainstSchema(item, schema.items!, `${path}[${index}]`));
      });
    }
  } else if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      errors.push(`${path}: expected object`);
      return errors;
    }
    const obj = value as Record<string, unknown>;
    for (const req of schema.required ?? []) {
      if (!(req in obj)) {
        errors.push(`${path}: missing required property "${req}"`);
      }
    }
    const props = schema.properties ?? {};
    for (const [key, propVal] of Object.entries(obj)) {
      if (key in props) {
        errors.push(...validateAgainstSchema(propVal, props[key], `${path}.${key}`));
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}: unknown property "${key}"`);
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        errors.push(...validateAgainstSchema(propVal, schema.additionalProperties, `${path}.${key}`));
      }
    }
  }

  return errors;
}

describe('cordon.schema.json', () => {
  const root = resolve(import.meta.dirname, '..');
  const schema = JSON.parse(readFileSync(join(root, 'schema', 'cordon.schema.json'), 'utf8')) as JsonSchema;

  it('validates cordon.example.json', () => {
    const example = JSON.parse(readFileSync(join(root, 'cordon.example.json'), 'utf8'));
    expect(validateAgainstSchema(example, schema)).toEqual([]);
  });

  it('validates the policy created by cordon init', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cordon-schema-'));
    try {
      const policyPath = join(dir, 'cordon.json');
      expect(initPolicy(policyPath)).toBe(true);
      const created = JSON.parse(readFileSync(policyPath, 'utf8'));
      expect(validateAgainstSchema(created, schema)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a policy with an unknown field', () => {
    const invalid = {
      version: 1,
      unknownField: true,
    };
    const errors = validateAgainstSchema(invalid, schema);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toContain('unknownField');
  });
});

import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RememberedHosts } from '../src/remembered.js';

describe('remembered hosts', () => {
  it('starts empty and remembers a host once added', () => {
    const hosts = new RememberedHosts(join(mkdtempSync(join(tmpdir(), 'cordon-')), 'remembered.json'));
    expect(hosts.list()).toEqual([]);
    expect(hosts.has('example.com')).toBe(false);
    hosts.add('example.com');
    expect(hosts.has('example.com')).toBe(true);
    expect(hosts.list()).toEqual(['example.com']);
  });

  it('does not treat a name like "toString" as a remembered host', () => {
    const hosts = new RememberedHosts(join(mkdtempSync(join(tmpdir(), 'cordon-')), 'remembered.json'));
    expect(hosts.has('toString')).toBe(false);
  });
});

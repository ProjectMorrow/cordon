import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RequestStore } from '../src/requests.js';

describe('request store', () => {
  it('keeps a request pending until a person decides', async () => {
    const store = new RequestStore(join(mkdtempSync(join(tmpdir(), 'cordon-')), 'requests'));
    const request = store.create({ kind: 'network', target: 'example.com:*', reason: 'test' });
    expect(store.get(request.id)?.status).toBe('pending');

    store.decide(request.id, 'approved');
    const decision = await store.waitFor(request.id, 5);
    expect(decision.allowed).toBe(true);
  });

  it('refuses when nobody answers in time', async () => {
    const store = new RequestStore(join(mkdtempSync(join(tmpdir(), 'cordon-')), 'requests'));
    const request = store.create({ kind: 'network', target: 'example.com:*', reason: 'test' });
    const decision = await store.waitFor(request.id, 0.001);
    expect(decision.allowed).toBe(false);
    expect(store.get(request.id)?.status).toBe('denied');
  });

  it('rejects an id that is not a plain file name', () => {
    const store = new RequestStore(join(mkdtempSync(join(tmpdir(), 'cordon-')), 'requests'));
    expect(() => store.get('../../etc/passwd')).toThrow('Invalid request id');
  });
});

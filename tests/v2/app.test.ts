import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../src/deps.js';
import { createTestApp, createTestDb } from './helpers.js';

let t: ReturnType<typeof createTestApp>;

beforeAll(async () => {
  const { db } = await createTestDb();
  t = createTestApp(db as unknown as Db);
});

describe('api v2', () => {
  it('reports health', async () => {
    const res = await t.call('/health');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; version: string };
    expect(body.ok).toBe(true);
    expect(body.version).toBe('v2');
  });

  it('returns JSON 404 for unknown routes', async () => {
    const res = await t.call('/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ ok: false, error: 'not_found' });
  });
});

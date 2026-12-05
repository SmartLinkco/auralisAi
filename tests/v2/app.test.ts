import { describe, expect, it } from 'vitest';
import { app } from '../../src/app';

describe('api v2', () => {
  it('reports health', async () => {
    const res = await app.request('/api/v2/health');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; version: string };
    expect(body.ok).toBe(true);
    expect(body.version).toBe('v2');
  });

  it('returns JSON 404 for unknown routes', async () => {
    const res = await app.request('/api/v2/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ ok: false, error: 'not_found' });
  });
});

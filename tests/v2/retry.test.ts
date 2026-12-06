import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWithRetry } from '../../src/lib/retry.js';

afterEach(() => vi.unstubAllGlobals());
const noWait = async () => {};

describe('fetchWithRetry', () => {
  it('retries temporary errors, then returns the success', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', f);
    const res = await fetchWithRetry('https://x.test', {}, [1, 1], noWait);
    expect(res.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('does not retry client errors', async () => {
    const f = vi.fn().mockResolvedValue(new Response('', { status: 400 }));
    vi.stubGlobal('fetch', f);
    expect((await fetchWithRetry('https://x.test', {}, [1, 1], noWait)).status).toBe(400);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('gives up after the last delay and returns the last answer', async () => {
    const f = vi.fn().mockResolvedValue(new Response('', { status: 503 }));
    vi.stubGlobal('fetch', f);
    expect((await fetchWithRetry('https://x.test', {}, [1, 1], noWait)).status).toBe(503);
    expect(f).toHaveBeenCalledTimes(3);
  });
});

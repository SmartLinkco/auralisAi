/** Status codes worth retrying: rate limits and temporary server trouble. */
export const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

/**
 * fetch with retries on RETRYABLE statuses and network errors. Waits `delays` ms between
 * attempts (default 2 s then 6 s, so at most ~8 s extra inside a scheduled function).
 */
export async function fetchWithRetry(
  input: string | URL,
  init: RequestInit,
  delays: number[] = [2000, 6000],
  sleep: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms))
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(input, init);
      if (!RETRYABLE.has(res.status) || attempt >= delays.length) return res;
    } catch (err) {
      if (attempt >= delays.length) throw err;
    }
    await sleep(delays[attempt]!);
  }
}

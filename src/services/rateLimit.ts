export interface RateLimitResult {
  allowed: boolean;
  /** seconds until the window resets */
  retryAfter: number;
}

export interface RateLimiter {
  /** Count one hit on `key`; allowed while hits in the current window are <= limit. */
  hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
}

/** Fixed-window limiter on Upstash Redis (REST pipeline: INCR, EXPIRE NX, TTL). */
export function upstashLimiter(url: string, token: string): RateLimiter {
  return {
    async hit(key, limit, windowSeconds) {
      const k = `rl:${key}`;
      const res = await fetch(`${url}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([
          ['INCR', k],
          ['EXPIRE', k, String(windowSeconds), 'NX'],
          ['TTL', k]
        ])
      });
      if (!res.ok) throw new Error(`Upstash error ${res.status}`);
      const [count, , ttl] = (await res.json()) as Array<{ result: number }>;
      const hits = count?.result ?? 0;
      return { allowed: hits <= limit, retryAfter: Math.max(ttl?.result ?? windowSeconds, 0) };
    }
  };
}

/** In-process limiter for tests and local development. */
export function memoryLimiter(now: () => number = Date.now): RateLimiter {
  const windows = new Map<string, { count: number; resetAt: number }>();
  return {
    async hit(key, limit, windowSeconds) {
      const t = now();
      let w = windows.get(key);
      if (!w || w.resetAt <= t) {
        w = { count: 0, resetAt: t + windowSeconds * 1000 };
        windows.set(key, w);
      }
      w.count++;
      return { allowed: w.count <= limit, retryAfter: Math.ceil((w.resetAt - t) / 1000) };
    }
  };
}

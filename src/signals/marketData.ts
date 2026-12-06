import { log } from '../lib/observe.js';
import { fetchWithRetry } from '../lib/retry.js';
import type { Candle } from './smc.js';

export const PAIRS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'GBP/JPY', 'AUD/USD', 'USD/CAD', 'EUR/JPY', 'AUD/JPY'] as const;

/**
 * Hourly candles to request. Twelve Data includes weekend hours, which are dropped before analysis,
 * so 2000 hours (~83 calendar days) leaves ~59 trading days: enough for the D1 SMA50.
 * Credits are per symbol, not per candle, so this costs the same as a smaller request.
 */
export const H1_CANDLES = 2000;

/**
 * Spot forex is closed from Friday ~21:00/22:00 to Sunday ~21:00/22:00 UTC (the hour shifts with
 * New York daylight saving). Treat Friday 21:00 to Sunday 22:00 UTC as closed, which covers both.
 * Twelve Data still serves quotes in that window; they are not tradable at the broker.
 */
export function isForexClosed(t: Date) {
  const day = t.getUTCDay();
  const hour = t.getUTCHours();
  return (day === 5 && hour >= 21) || day === 6 || (day === 0 && hour < 22);
}

export interface MarketData {
  /** Real hourly candles per pair, newest first. Pairs that failed are left out. */
  hourly(pairs: readonly string[]): Promise<Record<string, Candle[]>>;
}

type TdSeries = {
  status?: string;
  message?: string;
  values?: Array<{ datetime: string; open: string; high: string; low: string; close: string }>;
};

/**
 * Twelve Data time_series, all pairs in one batch request (1 credit per pair: 8 per run, within
 * the free plan's 8 credits/minute and 800/day). Times are requested in UTC.
 */
export function twelveData(apiKey: string): MarketData {
  return {
    async hourly(pairs) {
      const url = new URL('https://api.twelvedata.com/time_series');
      url.searchParams.set('symbol', pairs.join(','));
      url.searchParams.set('interval', '1h');
      url.searchParams.set('outputsize', String(H1_CANDLES));
      url.searchParams.set('timezone', 'UTC');
      const res = await fetchWithRetry(url, { headers: { Authorization: `apikey ${apiKey}` } });
      const body = (await res.json().catch(() => ({}))) as Record<string, TdSeries> & TdSeries;
      if (!res.ok || body.status === 'error') {
        throw new Error(`Twelve Data error: ${res.status} ${body.message ?? ''}`);
      }
      // One symbol answers with the series itself; several answer keyed by symbol.
      const bySymbol: Record<string, TdSeries> = pairs.length === 1 ? { [pairs[0]!]: body } : body;
      const out: Record<string, Candle[]> = {};
      for (const pair of pairs) {
        const s = bySymbol[pair];
        if (!s || s.status !== 'ok' || !s.values?.length) {
          log('warn', 'twelve data: no candles', { pair, message: s?.message ?? 'missing' });
          continue;
        }
        out[pair] = s.values
          .map(v => ({
            time: new Date(`${v.datetime.replace(' ', 'T')}Z`),
            open: Number(v.open),
            high: Number(v.high),
            low: Number(v.low),
            close: Number(v.close)
          }))
          .filter(c => [c.open, c.high, c.low, c.close].every(Number.isFinite))
          .sort((a, b) => b.time.getTime() - a.time.getTime());
      }
      return out;
    }
  };
}

import type { Candle } from './smc';

export const PAIRS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'GBP/JPY', 'AUD/USD', 'USD/CAD', 'EUR/JPY', 'AUD/JPY'] as const;

/** ~50 trading days of hourly candles: enough for D1 SMA50 after grouping. */
export const H1_CANDLES = 1200;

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
      const res = await fetch(url, { headers: { Authorization: `apikey ${apiKey}` } });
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
          console.warn(`Twelve Data: no candles for ${pair}: ${s?.message ?? 'missing'}`);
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

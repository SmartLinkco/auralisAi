/**
 * Historical hourly candles for the backtest, from Twelve Data, cached on disk (.cache/backtest)
 * so a rerun costs nothing.
 *
 * Shares the live job's API key and daily allowance, so it is careful with both:
 *  - checks the remaining daily credits first (that check is free) and stops if the download
 *    would leave the live jobs short
 *  - one request at a time, paced, and never in minutes 3-7 or 33-37 of the hour, when the hourly
 *    signal run (:05) and the outcome tracker (:35) make their requests
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Candle } from '../signals/smc.js';

const BASE = 'https://api.twelvedata.com';
const PAGE = 5000; // Twelve Data's largest outputsize
/** credits left for the live jobs after the download (they use ~200 a day) */
const KEEP_FOR_LIVE = 300;

interface Raw { datetime: string; open: string; high: string; low: string; close: string }

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** At most one request every 9 seconds across all pairs: under the free plan's 8 a minute. */
let lastRequest = 0;
async function paced() {
  const wait = lastRequest + 9_000 - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
}

/** Waits out the minutes the live jobs use the API. */
async function clearOfLiveJobs() {
  for (;;) {
    const m = new Date().getUTCMinutes();
    if (!((m >= 3 && m <= 7) || (m >= 33 && m <= 37))) return;
    await sleep(20_000);
  }
}

async function get(path: string, params: Record<string, string>, apiKey: string, retried = false): Promise<Record<string, unknown>> {
  const url = new URL(path, BASE);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { Authorization: `apikey ${apiKey}` } });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 429 && !retried && /current minute/.test(String(body.message))) {
    await sleep(65_000); // per-minute limit: wait it out once
    await clearOfLiveJobs();
    return get(path, params, apiKey, true);
  }
  if (!res.ok || body.status === 'error') throw new Error(`Twelve Data ${path}: ${res.status} ${String(body.message ?? '')}`);
  return body;
}

export async function creditsLeft(apiKey: string) {
  const u = await get('/api_usage', {}, apiKey);
  return { used: Number(u.daily_usage), limit: Number(u.plan_daily_limit) };
}

const toCandle = (v: Raw): Candle => ({
  time: new Date(`${v.datetime.replace(' ', 'T')}Z`),
  open: Number(v.open),
  high: Number(v.high),
  low: Number(v.low),
  close: Number(v.close)
});

/**
 * Hourly (or daily) candles for `pair` from `from` to `to`, oldest first. Pages backwards from `to`.
 * Each page is one credit.
 */
export async function hourlyHistory(pair: string, from: Date, to: Date, apiKey: string, cacheDir: string, say = console.log, interval: '1h' | '1day' = '1h') {
  await mkdir(cacheDir, { recursive: true });
  const tag = interval === '1h' ? '' : `-${interval}`;
  const file = join(cacheDir, `${pair.replace('/', '')}${tag}-${from.toISOString().slice(0, 10)}-${to.toISOString().slice(0, 10)}.json`);
  try {
    const cached = JSON.parse(await readFile(file, 'utf8')) as Raw[];
    return cached.map(toCandle);
  } catch {
    /* not cached yet */
  }
  const seen = new Map<string, Raw>();
  let end = to;
  for (let page = 0; page < 10; page++) {
    await clearOfLiveJobs();
    await paced();
    const body = await get(
      '/time_series',
      {
        symbol: pair,
        interval,
        outputsize: String(PAGE),
        timezone: 'UTC',
        start_date: from.toISOString().slice(0, 19).replace('T', ' '),
        end_date: end.toISOString().slice(0, 19).replace('T', ' ')
      },
      apiKey
    );
    const values = (body.values as Raw[] | undefined) ?? [];
    for (const v of values) seen.set(v.datetime, v);
    say(`  ${pair}: page ${page + 1}, ${values.length} candles back to ${values.at(-1)?.datetime ?? '—'}`);
    if (values.length < PAGE) break;
    const oldest = toCandle(values.at(-1)!).time;
    if (oldest <= from) break;
    end = new Date(oldest.getTime() - (interval === '1h' ? 3600e3 : 864e5));
  }
  const rows = [...seen.values()].sort((a, b) => a.datetime.localeCompare(b.datetime));
  await writeFile(file, JSON.stringify(rows));
  return rows.map(toCandle).filter(c => [c.open, c.high, c.low, c.close].every(Number.isFinite));
}

/** Pages needed for one pair over a period (for the credit check). */
export const pagesFor = (from: Date, to: Date) => Math.ceil((to.getTime() - from.getTime()) / 3600e3 / PAGE) + 1;

export async function ensureCredits(apiKey: string, needed: number) {
  const { used, limit } = await creditsLeft(apiKey);
  const left = limit - used;
  if (left - needed < KEEP_FOR_LIVE) {
    throw new Error(`Twelve Data: ${left} credits left today; the download needs ${needed} and the live jobs need about ${KEEP_FOR_LIVE}. Try after midnight UTC.`);
  }
  return { used, limit, left };
}

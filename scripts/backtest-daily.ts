/**
 * Backtest daily trend following (src/backtest/daily.ts) on as much daily history as Twelve Data
 * serves for the 8 pairs.
 *
 *   node --env-file=.env.local --import tsx scripts/backtest-daily.ts [--offline]
 *
 * Prices only. About 8-16 credits once, then cached in .cache/backtest.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DAILY_VARIANTS, simulateDaily, summariseDaily, type DailyTrade } from '../src/backtest/daily.js';
import { ensureCredits, hourlyHistory } from '../src/backtest/history.js';
import { PAIRS } from '../src/signals/marketData.js';

const offline = process.argv.includes('--offline');
const cacheDir = join(process.cwd(), '.cache', 'backtest');
const D = 864e5;
const today = new Date(Math.floor(Date.now() / D) * D);
const fetchFrom = new Date('2005-01-01T00:00:00Z');
const key = process.env.TWELVE_DATA_API_KEY ?? '';
if (!offline) {
  const c = await ensureCredits(key, PAIRS.length * 2);
  console.log(`Twelve Data: ${c.left} of ${c.limit} credits left today.`);
}

const series: Record<string, Awaited<ReturnType<typeof hourlyHistory>>> = {};
for (const pair of PAIRS) {
  const raw = await hourlyHistory(pair, fetchFrom, today, key, cacheDir, console.log, '1day');
  series[pair] = raw.filter(c => c.time.getUTCDay() !== 0 && c.time.getUTCDay() !== 6);
  console.log(`${pair}: ${series[pair].length} days from ${series[pair][0]?.time.toISOString().slice(0, 10)}`);
}

// signals from the first date every pair has a year of warm-up, to 60 days ago (trades can close)
const start = new Date(Math.max(...PAIRS.map(p => series[p]![260]?.time.getTime() ?? Infinity)));
const end = new Date(today.getTime() - 60 * D);
const years = (end.getTime() - start.getTime()) / (365.25 * D);
const split = new Date(start.getTime() + (end.getTime() - start.getTime()) * 0.6);
const f = (v: number | null, s = '') => (v === null ? '—' : `${v}${s}`);

const sections: string[] = [];
const all: Record<string, DailyTrade[]> = {};
for (const v of DAILY_VARIANTS) {
  const trades = PAIRS.flatMap(p => simulateDaily(p, series[p]!, v, start, end));
  all[v.id] = trades;
  const row = (label: string, ts: DailyTrade[], y: number) => {
    const s = summariseDaily(ts, y);
    return `| ${label} | ${s.trades} | ${s.perMonth} | ${f(s.winRate, '%')} | ${f(s.avgR)} | ${s.totalR} | ${f(s.profitFactor)} | ${s.maxDrawdownR} | ${s.worstLosingStreak} | ${f(s.avgDays)} |`;
  };
  const yearsList = [...new Set(trades.map(t => t.signalDay.getUTCFullYear()))].sort();
  sections.push(`### ${v.id}: ${v.label}

| Period | Trades | /month | Won | Avg R | Total R | Profit factor | Max drawdown R | Worst losing run | Avg days held |
|---|---|---|---|---|---|---|---|---|---|
${row('Whole', trades, years)}
${row('Earlier 60%', trades.filter(t => t.signalDay < split), years * 0.6)}
${row('Later 40%', trades.filter(t => t.signalDay >= split), years * 0.4)}
${yearsList.map(y => row(String(y), trades.filter(t => t.signalDay.getUTCFullYear() === y), 1)).join('\n')}

R by pair: ${PAIRS.map(p => `${p} ${Math.round(trades.filter(t => t.pair === p).reduce((a, t) => a + t.r, 0) * 10) / 10}`).join(' · ')}
`);
}

const report = `# Daily trend following backtest, ${today.toISOString().slice(0, 10)}

Signals ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)} (${years.toFixed(1)} years), 8 pairs, daily prices from Twelve Data. Earlier 60% ends ${split.toISOString().slice(0, 10)}.

- Trend: close above the 200-day average and above its level a year earlier (mirrored for SELL). Trigger: a close beyond the previous 20-day high/low. Entry at the next day's open. Stop 2 x the 20-day ATR. One trade per pair at a time.
- A day reaching both the stop and the target counts as the stop. The spread is charged once per trade. **Overnight swap is not included**; on trades held for weeks it can add or subtract a few pips a day depending on direction and broker (swap-free accounts differ).
- Parameters are the textbook ones, fixed before any result was seen.

${sections.join('\n')}`;
await mkdir(cacheDir, { recursive: true });
const out = join(cacheDir, `report-daily-${today.toISOString().slice(0, 10)}.md`);
await writeFile(out, report);
await writeFile(join(cacheDir, `trades-daily-${today.toISOString().slice(0, 10)}.json`), JSON.stringify(all, null, 1));
console.log(`\n${report}\nReport: ${out}`);

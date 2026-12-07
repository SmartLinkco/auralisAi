/**
 * Backtest the signal strategies on historical hourly prices.
 *
 *   node --env-file=.env.local --import tsx scripts/backtest.ts [--months 24] [--offline]
 *
 * Downloads (or reuses from .cache/backtest) Twelve Data hourly candles for the 8 pairs, replays
 * every strategy in src/backtest/rules.ts hour by hour, and writes a report to
 * .cache/backtest/report-<date>.md. Reads prices only: no database, no emails, no AI calls.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { prepare, simulate, SPREAD_PIPS, summarise, type Series, type Trade } from '../src/backtest/engine.js';
import { ensureCredits, hourlyHistory, pagesFor } from '../src/backtest/history.js';
import { STRATEGIES } from '../src/backtest/rules.js';
import { PAIRS } from '../src/signals/marketData.js';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : (process.argv[i + 1] ?? '');
};
const months = Number(arg('months') ?? 24);
const offline = process.argv.includes('--offline');
const cacheDir = join(process.cwd(), '.cache', 'backtest');
const D = 864e5;

// whole UTC days, so the cache file names stay stable within a day
const today = new Date(Math.floor(Date.now() / D) * D);
const to = new Date(today.getTime() - 7 * D); // a week back: signals near the end can still close
// whole days: the replay steps through hours that must line up with the candles
const from = new Date(to.getTime() - Math.round(months * 30.44) * D);
const fetchFrom = new Date(from.getTime() - 170 * D); // warm-up: 50-day average + 60-day momentum

const key = process.env.TWELVE_DATA_API_KEY;
if (!key && !offline) throw new Error('TWELVE_DATA_API_KEY is not set');

console.log(`Prices ${fetchFrom.toISOString().slice(0, 10)} to ${today.toISOString().slice(0, 10)}; signals ${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}`);
if (!offline) {
  const need = PAIRS.length * pagesFor(fetchFrom, today);
  const c = await ensureCredits(key!, need);
  console.log(`Twelve Data: ${c.left} of ${c.limit} credits left today; the download needs at most ${need} (none if cached).`);
}
const data: Record<string, Series> = {};
for (const pair of PAIRS) {
  const candles = await hourlyHistory(pair, fetchFrom, today, key ?? '', cacheDir);
  data[pair] = prepare(pair, candles);
  console.log(`${pair}: ${candles.length} candles, ${candles[0]?.time.toISOString().slice(0, 10)} to ${candles.at(-1)?.time.toISOString().slice(0, 10)}`);
}

const split = new Date(from.getTime() + (to.getTime() - from.getTime()) * 0.6);
const weeks = (a: Date, b: Date) => (b.getTime() - a.getTime()) / (7 * D);
const rows: Array<{ id: string; label: string; period: string; s: ReturnType<typeof summarise> }> = [];
const all: Record<string, Trade[]> = {};
for (const st of STRATEGIES) {
  const t0 = Date.now();
  const trades = simulate(st.rule, data, { from, to, gapHours: 4 });
  all[st.id] = trades;
  const early = trades.filter(t => t.createdAt < split);
  const late = trades.filter(t => t.createdAt >= split);
  rows.push({ id: st.id, label: st.label, period: 'whole', s: summarise(trades, weeks(from, to)) });
  rows.push({ id: st.id, label: st.label, period: 'earlier 60%', s: summarise(early, weeks(from, split)) });
  rows.push({ id: st.id, label: st.label, period: 'later 40%', s: summarise(late, weeks(split, to)) });
  console.log(`${st.id}: ${trades.length} signals in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

const f = (v: number | null, suffix = '') => (v === null ? '—' : `${v}${suffix}`);
const table = (period: string) =>
  [
    '| Strategy | Signals | /week | Filled | TP | SL | Expired | Not filled | TP rate | Break-even TP rate | Net pips | Avg R | Total R | Profit factor | Max drawdown R | Worst losing run |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows
      .filter(r => r.period === period)
      .map(({ id, s }) =>
        `| ${id} | ${s.signals} | ${s.perWeek} | ${s.filled} | ${s.tp} | ${s.sl} | ${s.expired} | ${s.notFilled} | ${f(s.tpRate, '%')} | ${f(s.breakEvenTpRate, '%')} | ${s.netPips} | ${f(s.avgR)} | ${s.totalR} | ${f(s.profitFactor)} | ${s.maxDrawdownR} | ${s.worstLosingStreak} |`
      )
  ].join('\n');

const byPair = (id: string) => {
  const ts = all[id]!.filter(t => t.r !== null);
  return PAIRS.map(p => {
    const x = ts.filter(t => t.pair === p);
    return `${p} ${x.length} trades, ${Math.round(x.reduce((a, t) => a + t.r!, 0) * 10) / 10} R`;
  }).join(' · ');
};

const report = `# Signal strategy backtest, ${today.toISOString().slice(0, 10)}

Signals from ${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)} (${months} months), 8 pairs, hourly prices from Twelve Data.
The earlier 60% ends ${split.toISOString().slice(0, 10)}.

**How it was run**
- The hourly run is replayed hour by hour: at most one signal an hour, none within 4 hours of the last, nothing while the market is closed, and only prices that had closed by then.
- Results use the live tracker's rules: the trade counts once a candle reaches the entry, it is not filled if that hasn't happened within 24 trading hours, a candle touching both stop and target counts as the stop, and it expires after 5 days.
- Every filled trade pays a spread: ${Object.entries(SPREAD_PIPS).map(([p, v]) => `${p} ${v}`).join(', ')} pips (an assumption, typical retail spreads).
- R = net pips divided by the stop distance. Avg R above 0 means the strategy made money after costs; the break-even TP rate is what the average reward:risk needs, before costs.
- The current rules are tested with code standing in for the review model's levels (gemini.ts rules), its confidence taken as 85. The real model also declines some setups, which this can't reproduce.
- v2's parameters were fixed before any result was seen. A result that appears in only one period is probably luck.

## Whole period
${table('whole')}

## Earlier 60%
${table('earlier 60%')}

## Later 40% (the check)
${table('later 40%')}

## R by pair
${STRATEGIES.map(s => `- **${s.id}**: ${byPair(s.id)}`).join('\n')}

## Strategies
${STRATEGIES.map(s => `- **${s.id}**: ${s.label}`).join('\n')}
`;
await mkdir(cacheDir, { recursive: true });
const out = join(cacheDir, `report-${today.toISOString().slice(0, 10)}.md`);
await writeFile(out, report);
await writeFile(join(cacheDir, `trades-${today.toISOString().slice(0, 10)}.json`), JSON.stringify(all, null, 1));
console.log(`\n${report}\nReport: ${out}`);

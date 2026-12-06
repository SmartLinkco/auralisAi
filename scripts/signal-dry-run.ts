/**
 * Runs the signal job on live market data WITHOUT saving or emailing anything, and prints what it
 * would do: per-pair setup scores, and the trade it would publish (or why not).
 *
 *   npx tsx --env-file=.env.local scripts/signal-dry-run.ts
 *   npx tsx --env-file=.env.local scripts/signal-dry-run.ts --ignore-market-hours   (on a weekend:
 *     analyses the last trading session instead of stopping at "market closed")
 */
import { depsFromEnv } from '../src/env.js';
import { runSignalJob } from '../src/signals/job.js';
import { isForexClosed, PAIRS } from '../src/signals/marketData.js';
import { analysePair, qualifyingDirection, scoreSetup } from '../src/signals/smc.js';

process.env.RESEND_FROM ??= 'unused@invalid.example'; // nothing is emailed in a dry run
const deps = depsFromEnv();
if (!deps.marketData || !deps.ai) throw new Error('Set TWELVE_DATA_API_KEY and GEMINI_API_KEY');

// Per-pair view of the same data the job will see
const candles = await deps.marketData.hourly(PAIRS);
console.log('pair      candles  data to (UTC)      H4        D1        zone          score  qualifies');
for (const pair of PAIRS) {
  const h1 = candles[pair]?.filter(c => !isForexClosed(c.time)); // as the job does
  if (!h1?.length) {
    console.log(`${pair.padEnd(9)} no data`);
    continue;
  }
  const a = analysePair(pair, h1);
  console.log(
    `${pair.padEnd(9)} ${String(h1.length).padEnd(8)} ${a.asOf.toISOString().slice(0, 16).replace('T', ' ')}  ` +
      `${a.h4.trend.padEnd(9)} ${a.d1.trend.padEnd(9)} ${(a.pd?.zone ?? '-').padEnd(13)} ${String(scoreSetup(a)).padEnd(6)} ` +
      (qualifyingDirection(a).direction ?? '-') + ': ' + qualifyingDirection(a).reason
  );
}

// Same job code as production, in dry-run mode, reusing the candles above
// (Twelve Data's free plan allows 8 credits a minute: one fetch of 8 pairs).
const result = await runSignalJob({ ...deps, marketData: { hourly: async () => candles } }, {
  dryRun: true,
  ignoreMarketHours: process.argv.includes('--ignore-market-hours')
});
console.log('\nJob result (dry run, nothing saved or sent):');
console.log(JSON.stringify(result, null, 2));
process.exit(0);

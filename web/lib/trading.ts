/**
 * Trading arithmetic for a USD trading account, and the signal job's schedule.
 * Pure functions: tested in tests/v2/trading.test.ts.
 */

export const EXNESS_URL = 'https://one.exnessonelink.com/a/vm3i9ej567';

/** A pip: 0.01 for pairs quoted in yen, 0.0001 otherwise. */
export const pipSize = (pair: string) => (pair.endsWith('/JPY') ? 0.01 : 0.0001);

export const pipsBetween = (pair: string, a: number, b: number) => Math.round((Math.abs(a - b) / pipSize(pair)) * 10) / 10;

/** Whether the value of a pip in USD needs a USD/JPY rate the signal itself doesn't carry. */
export const needsUsdJpy = (pair: string) => pair.endsWith('/JPY') && !pair.startsWith('USD/');

/**
 * USD value of one pip on one standard lot (100,000 units of the base currency).
 * Quoted in USD: 10. USD is the base: 10 quote units at the entry price. Yen crosses: through USD/JPY.
 */
export function pipValuePerLot(pair: string, entry: number, usdJpy?: number): number | null {
  const quoteUnits = 100_000 * pipSize(pair);
  if (pair.endsWith('/USD')) return quoteUnits;
  if (pair.startsWith('USD/')) return quoteUnits / entry;
  if (pair.endsWith('/JPY')) return usdJpy && usdJpy > 0 ? quoteUnits / usdJpy : null;
  return null;
}

export interface Sizing {
  riskAmount: number;
  stopPips: number;
  targetPips: number;
  pipValue: number;
  lots: number; // rounded down to 0.01; 0 when even 0.01 risks too much
  lossAtStop: number;
  gainAtTarget: number;
  minLotLoss: number; // what 0.01 lots would lose at the stop
}

export function sizeTrade(
  x: { pair: string; entry: number; stopLoss: number; takeProfit: number },
  balance: number,
  riskPercent: number,
  usdJpy?: number
): Sizing | null {
  const pipValue = pipValuePerLot(x.pair, x.entry, usdJpy);
  const stopPips = pipsBetween(x.pair, x.entry, x.stopLoss);
  if (!pipValue || !(balance > 0) || !(riskPercent > 0) || !(stopPips > 0)) return null;
  const targetPips = pipsBetween(x.pair, x.entry, x.takeProfit);
  const riskAmount = (balance * riskPercent) / 100;
  const lots = Math.floor((riskAmount / (stopPips * pipValue)) * 100 + 1e-9) / 100;
  return {
    riskAmount,
    stopPips,
    targetPips,
    pipValue,
    lots,
    lossAtStop: lots * stopPips * pipValue,
    gainAtTarget: lots * targetPips * pipValue,
    minLotLoss: 0.01 * stopPips * pipValue
  };
}

/** The forex week the signal job runs in: Sunday 22:00 to Friday 21:00 UTC. */
export function marketOpen(t: Date): boolean {
  const day = t.getUTCDay();
  const h = t.getUTCHours();
  if (day === 6) return false;
  if (day === 5 && h >= 21) return false;
  if (day === 0 && h < 22) return false;
  return true;
}

/** The next run of the hourly check (five past the hour) while the market is open. */
export function nextCheck(now: Date): Date {
  const t = new Date(now);
  t.setUTCSeconds(0, 0);
  t.setUTCMinutes(5);
  if (t.getTime() <= now.getTime()) t.setUTCHours(t.getUTCHours() + 1);
  for (let i = 0; i < 24 * 8 && !marketOpen(t); i++) t.setUTCHours(t.getUTCHours() + 1);
  return t;
}

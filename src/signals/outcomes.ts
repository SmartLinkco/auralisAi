/**
 * P2-08 Outcome Tracker: closes each published trade signal from real prices, so results are
 * recorded rather than claimed. Plain code, no AI.
 *
 * For every live trade signal without an outcome:
 *  - only hourly candles that START after the signal was published count (an earlier candle may
 *    hold prices from before publication)
 *  - walking forward, the first candle that reaches the stop loss or the take profit decides
 *  - a candle that reaches both counts as a stop-loss hit: hourly candles can't tell which came
 *    first, so the tracker takes the cautious reading
 *  - still open after MAX_OPEN_HOURS: expired, at the close of the last candle before then
 * Pips are signed: positive is a gain for someone who took the trade.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { auditLog, signalOutcomes, signals } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { calculatePips } from './levels.js';
import { isForexClosed } from './marketData.js';
import type { Candle } from './smc.js';

export const MAX_OPEN_HOURS = 120; // 5 days
const HOUR = 3600e3;

export interface OpenSignal {
  id: string;
  pair: string;
  direction: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  takeProfit: number;
  createdAt: Date;
}

export interface Outcome {
  result: 'tp_hit' | 'sl_hit' | 'expired';
  exitPrice: number;
  pips: number;
  closedAt: Date;
}

/** Decides one signal from candles (any order). Null while it is still open. */
export function decideOutcome(s: OpenSignal, candles: Candle[], now: Date): Outcome | null {
  const deadline = new Date(s.createdAt.getTime() + MAX_OPEN_HOURS * HOUR);
  const after = candles
    .filter(c => c.time.getTime() >= s.createdAt.getTime() && c.time < deadline)
    .sort((a, b) => a.time.getTime() - b.time.getTime());
  const signed = (exit: number) => {
    const pips = calculatePips(s.pair, s.entry, exit);
    const gained = s.direction === 'BUY' ? exit > s.entry : exit < s.entry;
    return exit === s.entry ? 0 : gained ? pips : -pips;
  };
  for (const c of after) {
    // An hourly candle closes an hour after it opens; it can only decide once complete.
    const closedAt = new Date(c.time.getTime() + HOUR);
    if (closedAt > now) break;
    const slHit = s.direction === 'BUY' ? c.low <= s.stopLoss : c.high >= s.stopLoss;
    const tpHit = s.direction === 'BUY' ? c.high >= s.takeProfit : c.low <= s.takeProfit;
    if (slHit) return { result: 'sl_hit', exitPrice: s.stopLoss, pips: signed(s.stopLoss), closedAt };
    if (tpHit) return { result: 'tp_hit', exitPrice: s.takeProfit, pips: signed(s.takeProfit), closedAt };
  }
  if (now >= deadline) {
    const last = after.filter(c => c.time.getTime() + HOUR <= deadline.getTime()).at(-1);
    const exit = last?.close ?? s.entry;
    return { result: 'expired', exitPrice: exit, pips: signed(exit), closedAt: deadline };
  }
  return null;
}

export type TrackerResult =
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; reason: string }
  | { outcome: 'done'; checked: number; closed: Array<{ signalId: string; pair: string } & Outcome>; stillOpen: number };

export async function runOutcomeTracker(deps: Deps): Promise<TrackerResult> {
  const { db } = deps;
  const now = deps.now();
  const result = await (async (): Promise<TrackerResult> => {
    if (!deps.marketData) return { outcome: 'skipped', reason: 'market data not configured' };

    const rows = await db
      .select({ s: signals })
      .from(signals)
      .leftJoin(signalOutcomes, eq(signalOutcomes.signalId, signals.id))
      .where(and(eq(signals.type, 'signal'), eq(signals.status, 'live'), isNull(signalOutcomes.signalId)));
    const open: OpenSignal[] = rows
      .map(({ s }) => ({
        id: s.id,
        pair: s.pair ?? '',
        direction: s.direction as 'BUY' | 'SELL',
        entry: Number(s.entry),
        stopLoss: Number(s.stopLoss),
        takeProfit: Number(s.takeProfit),
        createdAt: s.createdAt
      }))
      .filter(s => s.pair && [s.entry, s.stopLoss, s.takeProfit].every(Number.isFinite));
    if (!open.length) return { outcome: 'skipped', reason: 'no open signals' };

    // Prices don't move while the market is closed, except an expiry may fall due.
    const anyDue = open.some(s => now.getTime() >= s.createdAt.getTime() + MAX_OPEN_HOURS * HOUR);
    if (isForexClosed(now) && !anyDue) return { outcome: 'skipped', reason: 'forex market closed' };

    let candles: Record<string, Candle[]>;
    try {
      candles = await deps.marketData.hourly([...new Set(open.map(s => s.pair))]);
    } catch (err) {
      return { outcome: 'failed', reason: err instanceof Error ? err.message : String(err) };
    }

    const closed: Array<{ signalId: string; pair: string } & Outcome> = [];
    for (const s of open) {
      const c = candles[s.pair];
      if (!c?.length) continue; // try again next run
      const o = decideOutcome(s, c, now);
      if (!o) continue;
      await db.transaction(async tx => {
        const inserted = await tx
          .insert(signalOutcomes)
          .values({ signalId: s.id, result: o.result, exitPrice: String(o.exitPrice), pips: String(o.pips), closedAt: o.closedAt })
          .onConflictDoNothing()
          .returning({ id: signalOutcomes.signalId });
        if (inserted.length) {
          await tx
            .update(signals)
            .set({ status: o.result === 'expired' ? 'expired' : 'closed' })
            .where(eq(signals.id, s.id));
        }
      });
      closed.push({ signalId: s.id, pair: s.pair, ...o });
    }
    return { outcome: 'done', checked: open.length, closed, stillOpen: open.length - closed.length };
  })();

  await db.insert(auditLog).values({ action: 'outcome_tracker', details: result });
  if (result.outcome === 'failed') {
    await deps.alert('outcome_tracker_failed', 'Outcome tracker could not fetch prices', { reason: result.reason });
  }
  return result;
}

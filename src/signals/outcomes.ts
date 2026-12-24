/**
 * P2-08 Outcome Tracker: closes each published trade signal from real prices, so results are
 * recorded rather than claimed. Plain code, no AI.
 *
 * For every live trade signal without an outcome:
 *  - only hourly candles that START after the signal was published count (an earlier candle may
 *    hold prices from before publication)
 *  - the trade counts only once a candle trades through the entry price (owner decision
 *    2026-12-07: before, a signal whose entry was never reached could still be scored). No fill
 *    within FILL_WINDOW_HOURS: not_filled, with no pips, left out of the take profit rate
 *  - in the candle that fills it, a stop-loss touch counts (it may have come after the fill) but a
 *    take-profit touch does not (it may have come before): the cautious reading
 *  - after that, the first candle that reaches the stop loss or the take profit decides; a candle
 *    that reaches both counts as a stop-loss hit, as hourly candles can't tell which came first
 *  - still open after MAX_OPEN_HOURS: expired, at the close of the last candle before then
 * Pips are signed: positive is a gain for someone who took the trade.
 *
 * Trades with an order type (src/signals/orders.ts; signals sent before it keep the rules above):
 *  - the entry must be reached by the trade's valid-until time (1 hour for a market order, 24 hours
 *    of open market for a limit or stop), else not_filled
 *  - a candle that reaches the take profit or the stop loss without reaching the entry first:
 *    cancelled, with no pips (the trade was never valid to take after that)
 */
import { and, eq, isNull } from 'drizzle-orm';
import { auditLog, shadowSignals, signalOutcomes, signals } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { openShadowSignals } from '../integrations/grok.js';
import { calculatePips } from './levels.js';
import { isForexClosed } from './marketData.js';
import { orderTypeFor, validUntilFor } from './orders.js';
import type { Candle } from './smc.js';

export const MAX_OPEN_HOURS = 120; // 5 days
/**
 * Entry not reached within this many tradable hourly candles after publication: the trade never
 * happened. Counted in candles seen, not clock time, so a weekend doesn't use it up and late data
 * can't end it early.
 */
export const FILL_WINDOW_HOURS = 24;
const HOUR = 3600e3;

export interface OpenSignal {
  id: string;
  pair: string;
  direction: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  takeProfit: number;
  createdAt: Date;
  /** set on trades with an order type: the entry must be reached before this */
  validUntil?: Date | null;
}

export type Outcome =
  | { result: 'tp_hit' | 'sl_hit' | 'expired'; exitPrice: number; pips: number; closedAt: Date; filledAt: Date }
  | { result: 'not_filled' | 'cancelled'; exitPrice: null; pips: null; closedAt: Date; filledAt: null };

/** Where a trade stands after the latest complete candle: its outcome once decided. */
export interface Progress {
  outcome: Outcome | null;
  filledAt: Date | null;
  /** close of the latest complete candle since it was sent */
  lastPrice: number | null;
}

/** Decides one signal from candles (any order). Null while it is still open. */
export function decideOutcome(s: OpenSignal, candles: Candle[], now: Date): Outcome | null {
  return trackOutcome(s, candles, now).outcome;
}

export function trackOutcome(s: OpenSignal, candles: Candle[], now: Date): Progress {
  let lastPrice: number | null = null;
  const done = (outcome: Outcome | null, filledAt: Date | null): Progress => ({ outcome, filledAt, lastPrice });
  const validUntil = s.validUntil ?? null;
  const deadline = new Date(s.createdAt.getTime() + MAX_OPEN_HOURS * HOUR);
  const after = candles
    // weekend quotes aren't tradable at the broker
    .filter(c => c.time.getTime() >= s.createdAt.getTime() && c.time < deadline && !isForexClosed(c.time))
    .sort((a, b) => a.time.getTime() - b.time.getTime());
  const signed = (exit: number) => {
    const pips = calculatePips(s.pair, s.entry, exit);
    const gained = s.direction === 'BUY' ? exit > s.entry : exit < s.entry;
    return exit === s.entry ? 0 : gained ? pips : -pips;
  };
  let filledAt: Date | null = null;
  let waited = 0;
  for (const c of after) {
    // Valid-until passed without a fill: every candle inside the window has been checked.
    if (!filledAt && validUntil && c.time >= validUntil) return done({ result: 'not_filled', exitPrice: null, pips: null, closedAt: validUntil, filledAt: null }, null);
    // An hourly candle closes an hour after it opens; it can only decide once complete.
    const closedAt = new Date(c.time.getTime() + HOUR);
    if (closedAt > now) break;
    lastPrice = c.close;
    const slHit = s.direction === 'BUY' ? c.low <= s.stopLoss : c.high >= s.stopLoss;
    const tpHit = s.direction === 'BUY' ? c.high >= s.takeProfit : c.low <= s.takeProfit;
    if (!filledAt) {
      if (c.low > s.entry || c.high < s.entry) {
        // entry not reached in this candle
        if (validUntil) {
          if (tpHit || slHit) return done({ result: 'cancelled', exitPrice: null, pips: null, closedAt, filledAt: null }, null);
        } else if (++waited >= FILL_WINDOW_HOURS) return done({ result: 'not_filled', exitPrice: null, pips: null, closedAt, filledAt: null }, null);
        continue;
      }
      filledAt = c.time;
      if (slHit) return done({ result: 'sl_hit', exitPrice: s.stopLoss, pips: signed(s.stopLoss), closedAt, filledAt }, filledAt);
      continue; // a take profit in the fill candle may have come before the fill
    }
    if (slHit) return done({ result: 'sl_hit', exitPrice: s.stopLoss, pips: signed(s.stopLoss), closedAt, filledAt }, filledAt);
    if (tpHit) return done({ result: 'tp_hit', exitPrice: s.takeProfit, pips: signed(s.takeProfit), closedAt, filledAt }, filledAt);
  }
  if (!filledAt) return done(null, null); // still waiting for the entry (a 5-day gap in data leaves it open)
  if (now >= deadline) {
    const last = after.filter(c => c.time.getTime() + HOUR <= deadline.getTime()).at(-1);
    const exit = last?.close ?? s.entry;
    return done({ result: 'expired', exitPrice: exit, pips: signed(exit), closedAt: deadline, filledAt }, filledAt);
  }
  return done(null, filledAt);
}

export type TrackerResult =
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; reason: string }
  | {
      outcome: 'done';
      checked: number;
      closed: Array<{ signalId: string; pair: string } & Outcome>;
      stillOpen: number;
      /** Grok Bot shadow trades, scored by the same rules (present when there were any) */
      shadow?: { checked: number; closed: number };
    };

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
        createdAt: s.createdAt,
        validUntil: s.validUntil
      }))
      .filter(s => s.pair && [s.entry, s.stopLoss, s.takeProfit].every(Number.isFinite));
    const shadow = await openShadowSignals(deps);
    if (!open.length && !shadow.length) return { outcome: 'skipped', reason: 'no open signals' };

    // Prices don't move while the market is closed, except an expiry may fall due.
    const anyDue = [...open, ...shadow].some(s => now.getTime() >= s.createdAt.getTime() + MAX_OPEN_HOURS * HOUR);
    if (isForexClosed(now) && !anyDue) return { outcome: 'skipped', reason: 'forex market closed' };

    let candles: Record<string, Candle[]>;
    try {
      // one request for member and shadow signals together (Twelve Data: 8 credits a minute)
      // at most 8 symbols (the per-minute limit), members' pairs first; any shadow pair left out
      // is checked on a later run (outcomes are decided from all candles since publication)
      candles = await deps.marketData.hourly([...new Set([...open, ...shadow].map(s => s.pair))].slice(0, 8));
    } catch (err) {
      return { outcome: 'failed', reason: err instanceof Error ? err.message : String(err) };
    }

    const closed: Array<{ signalId: string; pair: string } & Outcome> = [];
    for (const s of open) {
      const c = candles[s.pair];
      if (!c?.length) continue; // try again next run
      const p = trackOutcome(s, c, now);
      const o = p.outcome;
      if (!o) {
        // still open: what the members' "valid to place" status reads
        await db
          .update(signals)
          .set({ filledAt: p.filledAt, lastPrice: p.lastPrice === null ? null : String(p.lastPrice), checkedAt: now })
          .where(eq(signals.id, s.id));
        continue;
      }
      await db.transaction(async tx => {
        const inserted = await tx
          .insert(signalOutcomes)
          .values({
            signalId: s.id,
            result: o.result,
            exitPrice: o.exitPrice === null ? null : String(o.exitPrice),
            pips: o.pips === null ? null : String(o.pips),
            closedAt: o.closedAt
          })
          .onConflictDoNothing()
          .returning({ id: signalOutcomes.signalId });
        if (inserted.length) {
          await tx
            .update(signals)
            .set({
              status: o.result === 'tp_hit' || o.result === 'sl_hit' ? 'closed' : 'expired',
              filledAt: o.filledAt,
              checkedAt: now
            })
            .where(eq(signals.id, s.id));
        }
      });
      closed.push({ signalId: s.id, pair: s.pair, ...o });
    }
    let shadowClosed = 0;
    for (const s0 of shadow) {
      const c = candles[s0.pair];
      if (!c?.length) continue;
      let s = s0;
      if (!s0.hasOrder) {
        // research trades from before order types: the first price after it was found sets them
        const first = c.filter(x => x.time >= s0.createdAt).sort((a, b) => a.time.getTime() - b.time.getTime())[0];
        if (!first) continue;
        const orderType = orderTypeFor(s0.direction, s0.entry, s0.stopLoss, first.open);
        s = { ...s0, validUntil: validUntilFor(orderType, s0.createdAt), hasOrder: true };
        await db
          .update(shadowSignals)
          .set({ orderType, refPrice: String(first.open), validUntil: s.validUntil })
          .where(eq(shadowSignals.id, s0.id));
      }
      const p = trackOutcome(s, c, now);
      const o = p.outcome;
      await db
        .update(shadowSignals)
        .set({
          // a rejected trade keeps its status: only its would-be result is recorded
          ...(o
            ? {
                ...(s.status === 'open' ? { status: 'closed' as const } : {}),
                result: o.result,
                exitPrice: o.exitPrice === null ? null : String(o.exitPrice),
                pips: o.pips === null ? null : String(o.pips),
                closedAt: o.closedAt
              }
            : {}),
          filledAt: o ? o.filledAt : p.filledAt,
          lastPrice: p.lastPrice === null ? null : String(p.lastPrice),
          checkedAt: now
        })
        .where(and(eq(shadowSignals.id, s.id), isNull(shadowSignals.result)));
      if (o) shadowClosed++;
    }
    return {
      outcome: 'done',
      checked: open.length,
      closed,
      stillOpen: open.length - closed.length,
      ...(shadow.length ? { shadow: { checked: shadow.length, closed: shadowClosed } } : {})
    };
  })();

  await db.insert(auditLog).values({ action: 'outcome_tracker', details: result });
  if (result.outcome === 'failed') {
    await deps.alert('outcome_tracker_failed', 'Outcome tracker could not fetch prices', { reason: result.reason });
  }
  return result;
}

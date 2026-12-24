import { describe, expect, it } from 'vitest';
import { calculatePips } from '../../src/signals/levels.js';
import { addMarketHours, orderState, orderTypeFor, validUntilFor } from '../../src/signals/orders.js';
import { decideOutcome, trackOutcome, type OpenSignal } from '../../src/signals/outcomes.js';
import type { Candle } from '../../src/signals/smc.js';

const H = 3600e3;
const MON = new Date('2026-12-07T08:00:00Z'); // a Monday, market open
const at = (h: number) => new Date(MON.getTime() + h * H);
const candle = (h: number, high: number, low: number, close = (high + low) / 2): Candle => ({ time: at(h), open: close, high, low, close });
// BUY EUR/USD, entry 1.1000, stop 1.0990 (10 pips), take profit 1.1030
const buy = (validUntil: Date): OpenSignal => ({ id: 'b', pair: 'EUR/USD', direction: 'BUY', entry: 1.1, stopLoss: 1.099, takeProfit: 1.103, createdAt: MON, validUntil });

describe('order type', () => {
  it('is a market order near the price, else a limit (price comes back) or a stop (price breaks through)', () => {
    // stop distance 0.0010: market within 0.0001 of the entry
    expect(orderTypeFor('BUY', 1.1, 1.099, 1.10005)).toBe('market');
    expect(orderTypeFor('BUY', 1.1, 1.099, 1.1005)).toBe('buy_limit');
    expect(orderTypeFor('BUY', 1.1, 1.099, 1.0995)).toBe('buy_stop');
    expect(orderTypeFor('SELL', 1.1, 1.101, 1.0995)).toBe('sell_limit');
    expect(orderTypeFor('SELL', 1.1, 1.101, 1.1005)).toBe('sell_stop');
  });

  it('market orders are valid for an hour; limits and stops for 24 hours of open market, weekend skipped', () => {
    expect(validUntilFor('market', MON)).toEqual(at(1));
    expect(validUntilFor('buy_limit', MON)).toEqual(at(24));
    // Friday 20:00 UTC: one open hour, then closed until Sunday 22:00, then 23 more
    expect(addMarketHours(new Date('2026-12-11T20:00:00Z'), 24)).toEqual(new Date('2026-12-14T21:00:00Z'));
  });
});

describe('still valid to place', () => {
  const base = { direction: 'BUY' as const, entry: 1.1, stopLoss: 1.099, refPrice: 1.1, lastPrice: null, filledAt: null };
  const pips = (a: number, b: number) => calculatePips('EUR/USD', a, b);
  it('market: valid close to the entry; "don\'t chase" once price is more than a quarter of the stop away', () => {
    expect(orderState({ ...base, orderType: 'market', validUntil: at(1) }, MON, pips).state).toBe('valid');
    const far = orderState({ ...base, orderType: 'market', validUntil: at(1), lastPrice: 1.1004 }, MON, pips);
    expect(far).toMatchObject({ state: 'invalid' });
    expect(far.text).toContain('4 pips');
  });
  it('pending: waiting until filled or out of time', () => {
    expect(orderState({ ...base, orderType: 'buy_limit', validUntil: at(24) }, MON, pips).state).toBe('waiting');
    expect(orderState({ ...base, orderType: 'buy_limit', validUntil: at(24) }, at(24), pips).state).toBe('invalid');
    expect(orderState({ ...base, orderType: 'buy_limit', validUntil: at(24), filledAt: at(3) }, at(4), pips).state).toBe('filled');
  });
});

describe('outcomes with order rules', () => {
  it('take profit reached before the entry: cancelled, no pips', () => {
    // price runs up to 1.1031 without coming back down to 1.1000
    const o = decideOutcome(buy(at(24)), [candle(0, 1.1015, 1.1005), candle(1, 1.1031, 1.101)], at(3));
    expect(o).toMatchObject({ result: 'cancelled', pips: null, exitPrice: null });
  });

  it('stop loss reached by a gap that skips the entry: cancelled', () => {
    const o = decideOutcome(buy(at(24)), [candle(0, 1.1015, 1.1005), candle(1, 1.0995, 1.0985)], at(3));
    expect(o?.result).toBe('cancelled');
  });

  it('entry not reached before valid-until: not filled at that time (market: one hour)', () => {
    const o = decideOutcome(buy(at(1)), [candle(0, 1.102, 1.1005), candle(1, 1.102, 1.1005)], at(3));
    expect(o).toMatchObject({ result: 'not_filled', closedAt: at(1) });
    // still inside the window: open
    expect(decideOutcome(buy(at(24)), [candle(0, 1.102, 1.1005)], at(3))).toBeNull();
  });

  it('reports the fill and the latest close while the trade runs', () => {
    const p = trackOutcome(buy(at(24)), [candle(0, 1.1005, 1.0995, 1.1002), candle(1, 1.1012, 1.1001, 1.101)], at(3));
    expect(p).toMatchObject({ outcome: null, filledAt: at(0), lastPrice: 1.101 });
  });

  it('signals without an order type keep the old rules (no cancel before the entry)', () => {
    const legacy = { ...buy(at(24)), validUntil: null };
    expect(decideOutcome(legacy, [candle(0, 1.1015, 1.1005), candle(1, 1.1031, 1.101)], at(3))).toBeNull();
  });
});

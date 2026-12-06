import { describe, expect, it } from 'vitest';
import { marketOpen, nextCheck, pipValuePerLot, pipsBetween, sizeTrade } from '../../web/lib/trading.js';

describe('trade sizing (USD account)', () => {
  it('values a pip the way brokers do', () => {
    expect(pipValuePerLot('EUR/USD', 1.08)).toBe(10);
    expect(pipValuePerLot('USD/JPY', 150)).toBeCloseTo(6.6667, 3);
    expect(pipValuePerLot('USD/CAD', 1.25)).toBeCloseTo(8, 6);
    expect(pipValuePerLot('EUR/JPY', 174, 150)).toBeCloseTo(6.6667, 3);
    expect(pipValuePerLot('EUR/JPY', 174)).toBeNull(); // needs USD/JPY
  });

  it('counts pips per pair', () => {
    expect(pipsBetween('EUR/USD', 1.0845, 1.0825)).toBe(20);
    expect(pipsBetween('EUR/JPY', 174.076, 174.16)).toBe(8.4);
  });

  it('sizes so the stop costs at most the chosen risk, rounded down to 0.01 lots', () => {
    const r = sizeTrade({ pair: 'EUR/USD', entry: 1.0845, stopLoss: 1.0825, takeProfit: 1.0895 }, 1000, 1)!;
    expect(r.riskAmount).toBe(10);
    expect(r.lots).toBe(0.05); // 10 / (20 pips * $10)
    expect(r.lossAtStop).toBeCloseTo(10, 6);
    expect(r.gainAtTarget).toBeCloseTo(25, 6);
    const odd = sizeTrade({ pair: 'EUR/USD', entry: 1.0845, stopLoss: 1.0825, takeProfit: 1.0895 }, 1000, 1.3)!;
    expect(odd.lots).toBe(0.06);
    expect(odd.lossAtStop).toBeLessThanOrEqual(odd.riskAmount);
  });

  it('says 0 lots when even the smallest lot risks too much', () => {
    const r = sizeTrade({ pair: 'GBP/USD', entry: 1.27, stopLoss: 1.26, takeProfit: 1.29 }, 50, 1)!;
    expect(r.lots).toBe(0);
    expect(r.minLotLoss).toBeCloseTo(10, 6);
  });
});

describe('signal check schedule', () => {
  it('knows when the forex market is open', () => {
    expect(marketOpen(new Date('2026-12-04T20:59:00Z'))).toBe(true); // Friday
    expect(marketOpen(new Date('2026-12-04T21:00:00Z'))).toBe(false);
    expect(marketOpen(new Date('2026-12-05T12:00:00Z'))).toBe(false); // Saturday
    expect(marketOpen(new Date('2026-12-06T21:59:00Z'))).toBe(false); // Sunday
    expect(marketOpen(new Date('2026-12-06T22:00:00Z'))).toBe(true);
  });

  it('finds the next run at five past the hour, skipping the weekend', () => {
    expect(nextCheck(new Date('2026-12-07T10:04:59Z')).toISOString()).toBe('2026-12-07T10:05:00.000Z');
    expect(nextCheck(new Date('2026-12-07T10:05:00Z')).toISOString()).toBe('2026-12-07T11:05:00.000Z');
    expect(nextCheck(new Date('2026-12-04T20:30:00Z')).toISOString()).toBe('2026-12-06T22:05:00.000Z');
  });
});

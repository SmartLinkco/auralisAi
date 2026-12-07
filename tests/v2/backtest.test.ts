import { describe, expect, it } from 'vitest';
import { atr, ema, lastClosed, prepare, rsi, simulate, sma, SPREAD_PIPS, summarise, type Rule } from '../../src/backtest/engine.js';
import type { Candle } from '../../src/signals/smc.js';

const H = 3600e3;
const MON = new Date('2026-11-02T00:00:00Z'); // a Monday
const c = (h: number, close: number, range = 0.0004): Candle => ({
  time: new Date(MON.getTime() + h * H), open: close, high: close + range / 2, low: close - range / 2, close
});

describe('indicators', () => {
  it('sma and ema of a constant series are the constant', () => {
    expect(sma([2, 2, 2, 2], 3).slice(2)).toEqual([2, 2]);
    expect(ema([2, 2, 2, 2, 2], 3).slice(2)).toEqual([2, 2, 2]);
  });
  it('rsi is 100 when prices only rise and 0 when they only fall', () => {
    expect(rsi(Array.from({ length: 20 }, (_, i) => i), 14).at(-1)).toBe(100);
    expect(rsi(Array.from({ length: 20 }, (_, i) => 20 - i), 14).at(-1)).toBe(0);
  });
  it('atr of equal-range candles is that range', () => {
    expect(atr(Array.from({ length: 20 }, (_, i) => c(i, 1.1, 0.001)), 14).at(-1)).toBeCloseTo(0.001, 10);
  });
});

describe('simulate', () => {
  // two weeks of hourly candles drifting up 1 pip an hour
  const candles = Array.from({ length: 24 * 14 }, (_, h) => c(h, 1.1 + h * 0.0001));
  const data = { 'EUR/USD': prepare('EUR/USD', candles) };
  const buyEveryHour: Rule = t => {
    const s = data['EUR/USD'];
    const i = lastClosed(s.all, t, 1);
    const p = s.all[i]!.close;
    return { pair: 'EUR/USD', direction: 'BUY', entry: p, stopLoss: p - 0.002, takeProfit: p + 0.002 };
  };

  it('only sees candles that had closed', () => {
    const t = new Date(MON.getTime() + 10 * H);
    expect(data['EUR/USD'].all[lastClosed(data['EUR/USD'].all, t, 1)]!.time).toEqual(new Date(MON.getTime() + 9 * H));
  });

  it('keeps the gap between signals, skips the weekend, scores with the tracker and charges the spread', () => {
    const trades = simulate(buyEveryHour, data, { from: new Date(MON.getTime() + 24 * H), to: new Date(MON.getTime() + 24 * 13 * H), gapHours: 4 });
    const gaps = trades.slice(1).map((t, i) => (t.createdAt.getTime() - trades[i]!.createdAt.getTime()) / H);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(4);
    expect(trades.some(t => t.createdAt.getUTCDay() === 6)).toBe(false);
    const won = trades.find(t => t.outcome?.result === 'tp_hit')!;
    expect(won.netPips).toBe(20 - SPREAD_PIPS['EUR/USD']!);
    expect(won.r).toBeCloseTo((20 - 1) / 20, 5);
  });

  it('summarises with R, drawdown and losing runs', () => {
    const t = (r: number) => ({ r, netPips: r * 10, stopPips: 10, rewardPips: 20, outcome: { result: r > 0 ? 'tp_hit' : 'sl_hit' } }) as never;
    const s = summarise([t(2), t(-1), t(-1), t(-1), t(2)], 1);
    expect(s).toMatchObject({ tp: 2, sl: 3, tpRate: 40, totalR: 1, maxDrawdownR: 3, worstLosingStreak: 3, profitFactor: 1.33, breakEvenTpRate: 33.3 });
  });
});

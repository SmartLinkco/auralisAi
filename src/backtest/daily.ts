/**
 * Daily trend following, the horizon the published evidence covers (time-series momentum holds
 * for months, not hours). Backtest only.
 *
 * Signal, after a daily close, one open trade per pair at a time:
 *  - trend: close above its 200-day average AND higher than 252 trading days (about a year) ago;
 *    mirrored for SELL
 *  - entry trigger: close breaks the previous 20-day high (low for SELL)
 *  - entry at the next day's open (members act on the signal); stop 2 x the 20-day ATR
 *  - exit, by variant: a fixed take profit at `rr` x the stop with a time limit, or a trailing
 *    exit when the close breaks the 10-day low (high for SELL), which needs an "exit now" message
 *  - a day reaching both the stop and the target counts as the stop
 * Costs: the spread once per trade. Overnight swap is not modelled (stated in the report).
 */
import { calculatePips } from '../signals/levels.js';
import type { Candle } from '../signals/smc.js';
import { atr, sma, SPREAD_PIPS } from './engine.js';

export interface DailyTrade {
  pair: string;
  direction: 'BUY' | 'SELL';
  signalDay: Date;
  entry: number;
  stop: number;
  target: number | null;
  exit: number;
  exitDay: Date;
  how: 'target' | 'stop' | 'trail' | 'time';
  days: number;
  stopPips: number;
  netPips: number;
  r: number;
}

export interface DailyVariant {
  id: string;
  label: string;
  rr: number | null; // null: trailing exit
  maxDays: number;
}

export const DAILY_VARIANTS: DailyVariant[] = [
  { id: 'daily-2r', label: 'Daily trend, target 1:2, up to 30 trading days', rr: 2, maxDays: 30 },
  { id: 'daily-3r', label: 'Daily trend, target 1:3, up to 40 trading days', rr: 3, maxDays: 40 },
  { id: 'daily-trail', label: 'Daily trend, no target: exit on a 10-day reversal (needs exit messages)', rr: null, maxDays: 250 }
];

const highest = (c: Candle[], from: number, to: number) => Math.max(...c.slice(from, to).map(x => x.high));
const lowest = (c: Candle[], from: number, to: number) => Math.min(...c.slice(from, to).map(x => x.low));

/** `days`: one pair's daily candles, oldest first, trading days only. */
export function simulateDaily(pair: string, days: Candle[], v: DailyVariant, from: Date, to: Date): DailyTrade[] {
  const closes = days.map(d => d.close);
  const a20 = atr(days, 20);
  const s200 = sma(closes, 200);
  const trades: DailyTrade[] = [];
  let i = 252;
  while (i < days.length - 1) {
    const d = days[i]!;
    if (d.time < from) {
      i++;
      continue;
    }
    if (d.time > to) break;
    const up = d.close > s200[i]! && d.close > closes[i - 252]! && d.close > highest(days, i - 20, i);
    const down = d.close < s200[i]! && d.close < closes[i - 252]! && d.close < lowest(days, i - 20, i);
    if (!(up || down) || !Number.isFinite(a20[i]!)) {
      i++;
      continue;
    }
    const buy = up;
    const entry = days[i + 1]!.open;
    const risk = 2 * a20[i]!;
    const stop = buy ? entry - risk : entry + risk;
    const target = v.rr === null ? null : buy ? entry + v.rr * risk : entry - v.rr * risk;
    let exit = NaN, how: DailyTrade['how'] = 'time', j = i + 1;
    for (; j < days.length; j++) {
      const x = days[j]!;
      const hitStop = buy ? x.low <= stop : x.high >= stop;
      const hitTarget = target !== null && (buy ? x.high >= target : x.low <= target);
      if (hitStop) {
        exit = stop;
        how = 'stop';
        break;
      }
      if (hitTarget) {
        exit = target!;
        how = 'target';
        break;
      }
      if (v.rr === null && j - 10 > i && (buy ? x.close < lowest(days, j - 10, j) : x.close > highest(days, j - 10, j))) {
        exit = x.close;
        how = 'trail';
        break;
      }
      if (j - i >= v.maxDays) {
        exit = x.close;
        how = 'time';
        break;
      }
    }
    if (!Number.isFinite(exit)) break; // still open when the data ends
    const gross = calculatePips(pair, entry, exit) * (buy ? Math.sign(exit - entry) : Math.sign(entry - exit));
    const stopPips = calculatePips(pair, entry, stop);
    const netPips = gross - (SPREAD_PIPS[pair] ?? 2);
    trades.push({
      pair,
      direction: buy ? 'BUY' : 'SELL',
      signalDay: d.time,
      entry,
      stop,
      target,
      exit,
      exitDay: days[j]!.time,
      how,
      days: j - i,
      stopPips,
      netPips,
      r: netPips / stopPips
    });
    i = j + 1; // one trade per pair at a time
  }
  return trades;
}

export function summariseDaily(trades: DailyTrade[], years: number) {
  const sorted = [...trades].sort((a, b) => a.exitDay.getTime() - b.exitDay.getTime());
  const rs = sorted.map(t => t.r);
  const sum = rs.reduce((a, b) => a + b, 0);
  const wins = rs.filter(r => r > 0).reduce((a, b) => a + b, 0);
  const losses = -rs.filter(r => r < 0).reduce((a, b) => a + b, 0);
  let peak = 0, cum = 0, dd = 0, streak = 0, worst = 0;
  for (const r of rs) {
    cum += r;
    peak = Math.max(peak, cum);
    dd = Math.max(dd, peak - cum);
    streak = r < 0 ? streak + 1 : 0;
    worst = Math.max(worst, streak);
  }
  const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  return {
    trades: trades.length,
    perMonth: round(trades.length / Math.max(years * 12, 1), 1),
    winRate: trades.length ? round((100 * rs.filter(r => r > 0).length) / trades.length, 1) : null,
    avgR: trades.length ? round(sum / trades.length) : null,
    totalR: round(sum, 1),
    profitFactor: losses ? round(wins / losses) : null,
    maxDrawdownR: round(dd, 1),
    worstLosingStreak: worst,
    avgDays: trades.length ? round(trades.reduce((a, t) => a + t.days, 0) / trades.length, 1) : null
  };
}

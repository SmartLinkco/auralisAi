/**
 * Backtest engine: replays the hourly signal run over historical candles, hour by hour, with the
 * service's own constraints (one signal per run at most, the gap between signals, market hours),
 * scores every signal with the live outcome tracker's rules (decideOutcome: fill, cautious same-
 * candle reading, 5-day expiry) and charges a spread on every filled trade.
 *
 * A rule sees only candles that had closed by the hour it runs: no look-ahead.
 */
import { calculatePips } from '../signals/levels.js';
import { isForexClosed } from '../signals/marketData.js';
import { decideOutcome, MAX_OPEN_HOURS, type Outcome } from '../signals/outcomes.js';
import { aggregate, type Candle } from '../signals/smc.js';

const H = 3600e3;

/**
 * Round-trip spread charged on every filled trade, in pips. Typical retail standard-account
 * spreads in liquid hours; an assumption, stated in the report.
 */
export const SPREAD_PIPS: Record<string, number> = {
  'EUR/USD': 1.0,
  'GBP/USD': 1.3,
  'USD/JPY': 1.2,
  'AUD/USD': 1.2,
  'USD/CAD': 1.7,
  'EUR/JPY': 1.8,
  'GBP/JPY': 2.5,
  'AUD/JPY': 1.9
};

export const pipSize = (pair: string) => (pair.includes('JPY') ? 0.01 : 0.0001);

/* ---------- indicators (oldest-first arrays) ---------- */

export function ema(values: number[], n: number) {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length < n) return out;
  let e = values.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = e;
  const k = 2 / (n + 1);
  for (let i = n; i < values.length; i++) out[i] = e = values[i]! * k + e * (1 - k);
  return out;
}

export function sma(values: number[], n: number) {
  const out = new Array<number>(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!;
    if (i >= n) sum -= values[i - n]!;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** Wilder's RSI */
export function rsi(closes: number[], n = 14) {
  const out = new Array<number>(closes.length).fill(NaN);
  if (closes.length <= n) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= n;
  loss /= n;
  out[n] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** Wilder's average true range */
export function atr(c: Candle[], n = 14) {
  const out = new Array<number>(c.length).fill(NaN);
  if (c.length <= n) return out;
  const tr = c.map((x, i) => (i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - c[i - 1]!.close), Math.abs(x.low - c[i - 1]!.close))));
  let a = tr.slice(1, n + 1).reduce((s, v) => s + v, 0) / n;
  out[n] = a;
  for (let i = n + 1; i < c.length; i++) out[i] = a = (a * (n - 1) + tr[i]!) / n;
  return out;
}

/* ---------- data prepared once per pair ---------- */

export interface Series {
  pair: string;
  /** every candle as served, oldest first (weekend quotes included, as the live job receives them) */
  all: Candle[];
  /** index into `all` by candle start time */
  at: Map<number, number>;
  /** tradable candles only, oldest first, with indicators */
  h1: Candle[];
  h1At: Map<number, number>;
  ema20: number[];
  rsi14: number[];
  /** completed H4 and D1 candles, oldest first, with indicators */
  h4: Candle[];
  atrH4: number[];
  d1: Candle[];
  atrD1: number[];
  sma50D1: number[];
}

export function prepare(pair: string, candles: Candle[]): Series {
  const all = [...candles].sort((a, b) => a.time.getTime() - b.time.getTime());
  const h1 = all.filter(c => !isForexClosed(c.time));
  const newestFirst = [...h1].reverse();
  const h4 = aggregate(newestFirst, 4).reverse();
  const d1 = aggregate(newestFirst, 24).reverse();
  const closes = h1.map(c => c.close);
  return {
    pair,
    all,
    at: new Map(all.map((c, i) => [c.time.getTime(), i])),
    h1,
    h1At: new Map(h1.map((c, i) => [c.time.getTime(), i])),
    ema20: ema(closes, 20),
    rsi14: rsi(closes, 14),
    h4,
    atrH4: atr(h4, 14),
    d1,
    atrD1: atr(d1, 14),
    sma50D1: sma(d1.map(c => c.close), 50)
  };
}

/** Index of the last candle in `cs` (oldest first) that had closed by `t`, or -1. */
export function lastClosed(cs: Candle[], t: Date, hours: number) {
  let lo = 0, hi = cs.length - 1, ans = -1;
  const limit = t.getTime() - hours * H;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cs[mid]!.time.getTime() <= limit) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/* ---------- simulation ---------- */

export interface Proposal {
  pair: string;
  direction: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  takeProfit: number;
}

/** A strategy: at hour `t`, at most one signal, from candles closed by `t`. */
export type Rule = (t: Date, data: Record<string, Series>) => Proposal | null;

export interface Trade extends Proposal {
  createdAt: Date;
  outcome: Outcome | null; // null: still open when the data ends
  stopPips: number;
  rewardPips: number;
  netPips: number | null;
  r: number | null;
}

export function simulate(rule: Rule, data: Record<string, Series>, opts: { from: Date; to: Date; gapHours: number }) {
  const trades: Trade[] = [];
  let last = -Infinity;
  if (opts.from.getTime() % H) throw new Error('simulate: from must be on a whole hour');
  for (let t = opts.from.getTime(); t <= opts.to.getTime(); t += H) {
    const now = new Date(t);
    if (isForexClosed(now)) continue; // the live run finds no fresh prices
    if (t - last < opts.gapHours * H) continue;
    const p = rule(now, data);
    if (!p) continue;
    last = t;
    const s = data[p.pair]!;
    const i = lastClosed(s.all, now, 0) + 1; // first candle starting at or after t
    const future = s.all.slice(Math.max(i, 0), i + MAX_OPEN_HOURS + 2);
    const outcome = decideOutcome({ id: '', ...p, createdAt: now }, future, opts.to);
    const stopPips = calculatePips(p.pair, p.entry, p.stopLoss);
    const filled = outcome && outcome.result !== 'not_filled';
    const netPips = filled ? Math.round((outcome.pips - (SPREAD_PIPS[p.pair] ?? 2)) * 10) / 10 : null;
    trades.push({
      ...p,
      createdAt: now,
      outcome,
      stopPips,
      rewardPips: calculatePips(p.pair, p.entry, p.takeProfit),
      netPips,
      r: netPips === null || !stopPips ? null : netPips / stopPips
    });
  }
  return trades;
}

/* ---------- results ---------- */

export function summarise(trades: Trade[], weeks: number) {
  const n = (r: string) => trades.filter(t => t.outcome?.result === r).length;
  const tp = n('tp_hit'), sl = n('sl_hit');
  const filled = trades.filter(t => t.r !== null);
  const rs = filled.map(t => t.r!);
  const sumR = rs.reduce((a, b) => a + b, 0);
  const wins = rs.filter(r => r > 0).reduce((a, b) => a + b, 0);
  const losses = -rs.filter(r => r < 0).reduce((a, b) => a + b, 0);
  let peak = 0, cum = 0, maxDd = 0, streak = 0, worstStreak = 0;
  for (const r of rs) {
    cum += r;
    peak = Math.max(peak, cum);
    maxDd = Math.max(maxDd, peak - cum);
    streak = r < 0 ? streak + 1 : 0;
    worstStreak = Math.max(worstStreak, streak);
  }
  const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  return {
    signals: trades.length,
    perWeek: round(trades.length / Math.max(weeks, 1), 1),
    filled: filled.length,
    tp,
    sl,
    expired: n('expired'),
    notFilled: n('not_filled'),
    open: trades.filter(t => !t.outcome).length,
    tpRate: tp + sl ? round((tp / (tp + sl)) * 100, 1) : null,
    /** take profit rate needed to break even at the average reward:risk, before costs */
    breakEvenTpRate: filled.length ? round((100 * 1) / (1 + avg(filled.map(t => t.rewardPips / t.stopPips))), 1) : null,
    netPips: round(filled.reduce((a, t) => a + t.netPips!, 0), 1),
    avgR: filled.length ? round(sumR / filled.length) : null,
    totalR: round(sumR, 1),
    profitFactor: losses ? round(wins / losses) : null,
    maxDrawdownR: round(maxDd, 1),
    worstLosingStreak: worstStreak,
    avgStopPips: filled.length ? round(avg(filled.map(t => t.stopPips)), 1) : null
  };
}

const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

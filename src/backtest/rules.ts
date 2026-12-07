/**
 * Strategies the backtest compares. Parameters were fixed before any result was seen; the report
 * splits the period so a result that holds only in one half is visible.
 */
import { isForexClosed, PAIRS } from '../signals/marketData.js';
import { aggregate, analysePair, confirmSetup, findSwingPoints, qualifyingDirection, scoreSetup, type Candle, type PairAnalysis } from '../signals/smc.js';
import { STRATEGY_DEFAULTS } from '../signals/strategy.js';
import { lastClosed, pipSize, type Proposal, type Rule, type Series } from './engine.js';

const H = 3600e3;
/** the live job's request size: 2000 hourly candles, weekend hours then dropped */
const LIVE_WINDOW = 2000;

/** What the live job's analysis would have seen at `t`, newest first. */
function liveWindow(s: Series, t: Date): Candle[] | null {
  const i = s.at.get(t.getTime() - H);
  if (i === undefined) return null; // no fresh candle: the live job skips the pair
  const out: Candle[] = [];
  for (let j = i; j >= 0 && j > i - LIVE_WINDOW; j--) if (!isForexClosed(s.all[j]!.time)) out.push(s.all[j]!);
  return out.length >= 200 ? out : null;
}

/**
 * Stand-in for the review model's levels, following the rules it is given (gemini.ts):
 * entry at the current price, stop beyond both the order block and the liquidity level, take
 * profit at the next liquidity level or gap that gives at least `minRR`. No such level: the model
 * would answer NONE.
 */
function modelLevels(a: PairAnalysis, h4: Candle[], direction: 'BUY' | 'SELL', minRR: number): Proposal | null {
  const price = a.price;
  const pip = pipSize(a.pair);
  const buy = direction === 'BUY';
  const below = (v: number) => (buy ? v < price : v > price);
  const obEdge = (buy ? a.orderBlocks.bullish.map(z => z.low) : a.orderBlocks.bearish.map(z => z.high)).filter(below);
  const liq = [...(buy ? a.liquidity.sellSide : a.liquidity.buySide), ...findSwingPoints(h4, buy ? 'low' : 'high')].filter(below);
  if (!obEdge.length && !liq.length) return null;
  const nearest = (vs: number[]) => (vs.length ? (buy ? Math.max(...vs) : Math.min(...vs)) : null);
  const anchors = [nearest(obEdge), nearest(liq)].filter((v): v is number => v !== null);
  const base = buy ? Math.min(...anchors) : Math.max(...anchors); // beyond both
  const stop = buy ? base - 2 * pip : base + 2 * pip;
  const risk = Math.abs(price - stop);
  if (risk < 5 * pip) return null;
  const above = (v: number) => (buy ? v > price : v < price);
  const targets = [
    ...(buy ? a.liquidity.buySide : a.liquidity.sellSide),
    ...findSwingPoints(h4, buy ? 'high' : 'low'),
    ...(buy ? a.fvgs.bearish.map(z => z.low) : a.fvgs.bullish.map(z => z.high))
  ]
    .filter(above)
    .sort((x, y) => (buy ? x - y : y - x));
  const tp = targets.find(v => Math.abs(v - price) / risk >= minRR);
  if (tp === undefined) return null;
  return { pair: a.pair, direction, entry: price, stopLoss: stop, takeProfit: tp };
}

/**
 * The live strategy (version 0 settings), with modelLevels in place of the review model. The
 * model's own confidence is taken as 85, its lowest acceptable figure: in production it answers
 * 85-100, and the code's 3-verified-factor rule is what decides.
 */
export function currentRule(opts: { modelMinRR: number }): Rule {
  const st = STRATEGY_DEFAULTS;
  return (t, data) => {
    const analyses: Array<{ a: PairAnalysis; h4: Candle[] }> = [];
    for (const pair of st.pairs) {
      const s = data[pair];
      const w = s && liveWindow(s, t);
      if (!w) continue;
      const a = analysePair(pair, w);
      analyses.push({ a, h4: aggregateH4(w) });
    }
    if (!analyses.length) return null;
    const scored = analyses.map(x => ({ ...x, score: scoreSetup(x.a) }));
    const best = scored.reduce((p, q) => (q.score > p.score ? q : p));
    if (best.score < st.minSetupScore) return null;
    const q = qualifyingDirection(best.a);
    if (!q.direction) return null;
    const p = modelLevels(best.a, best.h4, q.direction, opts.modelMinRR);
    if (!p) return null;
    const ratio = Math.abs(p.takeProfit - p.entry) / Math.abs(p.entry - p.stopLoss);
    if (ratio < st.minRiskReward) return null;
    const check = confirmSetup(best.a, { direction: q.direction, entry: p.entry, ratio, confidence: 85 }, st);
    return check.validated ? p : null;
  };
}

// analysePair builds H4 internally but doesn't return it; the stand-in needs its swing points
const aggregateH4 = (w: Candle[]) => aggregate(w, 4);

/**
 * v2 trend pullback:
 *  - direction from the daily trend: last completed day above its 50-day average AND higher than
 *    60 trading days earlier (about 3 months of momentum); mirrored for SELL
 *  - entry when an hourly pullback ends: RSI(14) went below 35 (above 65 for SELL) within the last
 *    6 hours, and the close crosses back over the 20-hour EMA
 *  - only in London and New York hours (07:00-16:59 UTC), when spreads are tightest
 *  - stop 1.5 x the 4-hour ATR, take profit `rr` times that
 *  - several pairs at once: the strongest trend relative to its daily range wins
 *  - `smc`: also require one Smart Money confirmation (zone, order block or a matching sweep)
 */
export function v2Rule(opts: { rr: number; session: boolean; smc: boolean }): Rule {
  return (t, data) => {
    const hour = new Date(t.getTime() - H).getUTCHours();
    if (opts.session && (hour < 7 || hour > 16)) return null;
    let best: { p: Proposal; strength: number } | null = null;
    for (const pair of PAIRS) {
      const s = data[pair];
      if (!s) continue;
      const i = s.h1At.get(t.getTime() - H);
      if (i === undefined || i < 30) continue;
      const d = lastClosed(s.d1, t, 24);
      if (d < 60 || !Number.isFinite(s.sma50D1[d]!)) continue;
      const close = s.d1[d]!.close;
      const up = close > s.sma50D1[d]! && close > s.d1[d - 60]!.close;
      const down = close < s.sma50D1[d]! && close < s.d1[d - 60]!.close;
      if (!up && !down) continue;
      const c = s.h1[i]!.close, prev = s.h1[i - 1]!.close;
      const e = s.ema20[i]!, ePrev = s.ema20[i - 1]!;
      const recent = s.rsi14.slice(i - 5, i + 1);
      const pulledBack = up ? Math.min(...recent) < 35 : Math.max(...recent) > 65;
      const turned = up ? prev <= ePrev && c > e : prev >= ePrev && c < e;
      if (!pulledBack || !turned) continue;
      const k = lastClosed(s.h4, t, 4);
      const a4 = s.atrH4[k];
      if (k < 0 || !a4 || !Number.isFinite(a4)) continue;
      if (opts.smc) {
        const w = liveWindow(s, t);
        if (!w) continue;
        const a = analysePair(pair, w);
        const ok = up
          ? a.pd?.zone === 'discount' || a.orderBlocks.bullish.some(z => c >= z.low && c <= z.high * 1.001) || a.liquidity.recentSweep === 'ssl_swept'
          : a.pd?.zone === 'premium' || a.orderBlocks.bearish.some(z => c <= z.high && c >= z.low * 0.999) || a.liquidity.recentSweep === 'bsl_swept';
        if (!ok) continue;
      }
      const risk = 1.5 * a4;
      const p: Proposal = {
        pair,
        direction: up ? 'BUY' : 'SELL',
        entry: c,
        stopLoss: up ? c - risk : c + risk,
        takeProfit: up ? c + opts.rr * risk : c - opts.rr * risk
      };
      const strength = Math.abs(close / s.d1[d - 60]!.close - 1) / (s.atrD1[d]! / close);
      if (!best || strength > best.strength) best = { p, strength };
    }
    return best?.p ?? null;
  };
}

export const STRATEGIES: Array<{ id: string; label: string; rule: Rule }> = [
  { id: 'current', label: 'Current rules (model aims for 1:3, as instructed)', rule: currentRule({ modelMinRR: 3 }) },
  { id: 'current-1r', label: 'Current rules, any target the code accepts (1:1+)', rule: currentRule({ modelMinRR: 1 }) },
  { id: 'v2', label: 'v2 trend pullback, 1:2, London/NY hours', rule: v2Rule({ rr: 2, session: true, smc: false }) },
  { id: 'v2-1.5r', label: 'v2, 1:1.5', rule: v2Rule({ rr: 1.5, session: true, smc: false }) },
  { id: 'v2-3r', label: 'v2, 1:3', rule: v2Rule({ rr: 3, session: true, smc: false }) },
  { id: 'v2-allhours', label: 'v2, 1:2, any hour', rule: v2Rule({ rr: 2, session: false, smc: false }) },
  { id: 'v2-smc', label: 'v2, 1:2, plus one Smart Money confirmation', rule: v2Rule({ rr: 2, session: true, smc: true }) }
];

/**
 * Smart Money Concepts analysis, ported from SignalGenerator.gs with two deliberate changes:
 *
 *  1. Real candles only. The Apps Script version invented H1/H4 candles from daily bars with
 *     Math.random(); here H4 and D1 are built by grouping real hourly candles.
 *  2. No invented zones. The old detectors returned made-up order blocks, gaps and liquidity
 *     levels at fixed % offsets when none were found; here an empty list means none was found.
 *
 * All candle arrays are newest first, as in the original.
 */

export interface Candle {
  time: Date;
  open: number;
  high: number;
  low: number;
  close: number;
}

export type Trend = 'bullish' | 'bearish' | 'ranging';

/** Groups newest-first hourly candles into `hours`-hour candles aligned to UTC (4 = H4, 24 = D1). */
export function aggregate(h1: Candle[], hours: number): Candle[] {
  const buckets = new Map<number, Candle[]>();
  for (const c of h1) {
    const key = Math.floor(c.time.getTime() / (hours * 3600e3));
    const list = buckets.get(key) ?? [];
    list.push(c);
    buckets.set(key, list);
  }
  return [...buckets.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([key, cs]) => {
      const oldestFirst = [...cs].sort((a, b) => a.time.getTime() - b.time.getTime());
      return {
        time: new Date(key * hours * 3600e3),
        open: oldestFirst[0]!.open,
        high: Math.max(...cs.map(c => c.high)),
        low: Math.min(...cs.map(c => c.low)),
        close: oldestFirst[oldestFirst.length - 1]!.close
      };
    });
}

export function sma(candles: Candle[], period: number) {
  if (candles.length < period) return null;
  return candles.slice(0, period).reduce((s, c) => s + c.close, 0) / period;
}

export function findSwingPoints(candles: Candle[], type: 'high' | 'low') {
  const points: number[] = [];
  const lookback = 5;
  if (candles.length < lookback * 2 + 1) return points;
  for (let i = lookback; i < Math.min(candles.length - lookback, 50); i++) {
    const v = type === 'high' ? candles[i]!.high : candles[i]!.low;
    let swing = true;
    for (let j = 1; j <= lookback; j++) {
      const l = type === 'high' ? candles[i - j]!.high : candles[i - j]!.low;
      const r = type === 'high' ? candles[i + j]!.high : candles[i + j]!.low;
      if (type === 'high' ? l >= v || r >= v : l <= v || r <= v) {
        swing = false;
        break;
      }
    }
    if (swing) points.push(v);
  }
  return points.slice(0, 5);
}

export function calculateTrend(candles: Candle[]): { trend: Trend; strength: number } {
  if (candles.length < 10) return { trend: 'ranging', strength: 50 };
  const s20 = sma(candles, 20);
  const s50 = sma(candles, 50);
  if (s20 === null || s50 === null) return { trend: 'ranging', strength: 50 };
  const price = candles[0]!.close;
  let trend: Trend = 'ranging';
  let strength = 50;
  if (price > s20 && price > s50 && s20 > s50) {
    trend = 'bullish';
    strength = Math.min(90, 60 + Math.abs(((price - s50) / s50) * 100) * 30);
  } else if (price < s20 && price < s50 && s20 < s50) {
    trend = 'bearish';
    strength = Math.min(90, 60 + Math.abs(((s50 - price) / s50) * 100) * 30);
  }
  const highs = findSwingPoints(candles, 'high');
  const lows = findSwingPoints(candles, 'low');
  if (highs.length >= 2 && lows.length >= 2) {
    if (highs[0]! > highs[1]! && lows[0]! > lows[1]! && trend === 'bullish') strength += 10;
    else if (highs[0]! < highs[1]! && lows[0]! < lows[1]! && trend === 'bearish') strength += 10;
  }
  return { trend, strength: Math.round(Math.min(100, strength)) };
}

export interface Zone {
  low: number;
  high: number;
  strength?: number;
  time: Date;
}

export function detectOrderBlocks(candles: Candle[], price: number) {
  const bullish: Zone[] = [];
  const bearish: Zone[] = [];
  if (candles.length < 10) return { bullish, bearish };
  for (let i = 1; i < Math.min(candles.length - 1, 50); i++) {
    const cur = candles[i]!;
    const next = candles[i - 1]!;
    const curSize = Math.abs(cur.close - cur.open);
    const nextSize = Math.abs(next.close - next.open);
    if (curSize === 0 || nextSize <= curSize * 1.5) continue;
    const strength = Math.round(Math.min(100, 70 + (nextSize / curSize) * 10));
    // Bullish OB: last bearish candle before a strong bullish move, within 0.5% of price
    if (cur.close < cur.open && next.close > next.open && Math.abs(price - cur.low) / price < 0.005 && bullish.length < 3) {
      bullish.push({ low: cur.low, high: cur.open, strength, time: cur.time });
    }
    if (cur.close > cur.open && next.close < next.open && Math.abs(price - cur.high) / price < 0.005 && bearish.length < 3) {
      bearish.push({ low: cur.close, high: cur.high, strength, time: cur.time });
    }
    if (bullish.length >= 3 && bearish.length >= 3) break;
  }
  return { bullish, bearish };
}

export function detectFairValueGaps(candles: Candle[], price: number) {
  const bullish: Zone[] = [];
  const bearish: Zone[] = [];
  if (candles.length < 10) return { bullish, bearish };
  for (let i = 0; i < Math.min(candles.length - 2, 30); i++) {
    const c1 = candles[i + 2]!; // oldest
    const c3 = candles[i]!; // newest
    if (c1.high < c3.low) {
      const gap = c3.low - c1.high;
      if (gap > c1.high * 0.0005 && Math.abs(price - c1.high) / price < 0.003 && bullish.length < 3) {
        bullish.push({ low: c1.high, high: c3.low, time: c3.time });
      }
    }
    if (c1.low > c3.high) {
      const gap = c1.low - c3.high;
      if (gap > c1.low * 0.0005 && Math.abs(price - c3.high) / price < 0.003 && bearish.length < 3) {
        bearish.push({ low: c3.high, high: c1.low, time: c3.time });
      }
    }
    if (bullish.length >= 3 && bearish.length >= 3) break;
  }
  return { bullish, bearish };
}

export function detectLiquidity(candles: Candle[]) {
  const buySide: number[] = [];
  const sellSide: number[] = [];
  let recentSweep: 'bsl_swept' | 'ssl_swept' | null = null;
  if (candles.length < 20) return { buySide, sellSide, recentSweep };

  const equalLevels = (points: number[], out: number[]) => {
    for (let i = 0; i < Math.min(points.length - 1, 3); i++) {
      const avg = (points[i]! + points[i + 1]!) / 2;
      if (Math.abs(points[i]! - points[i + 1]!) <= avg * 0.001) out.push(avg);
    }
  };
  equalLevels(findSwingPoints(candles, 'high'), buySide);
  equalLevels(findSwingPoints(candles, 'low'), sellSide);

  for (const c of candles.slice(0, 10)) {
    if (buySide.some(l => c.high > l && c.close < l)) recentSweep = 'bsl_swept';
    else if (sellSide.some(l => c.low < l && c.close > l)) recentSweep = 'ssl_swept';
    if (recentSweep) break;
  }
  return { buySide, sellSide, recentSweep };
}

export function premiumDiscount(d1: Candle[], price: number) {
  if (d1.length < 5) return null;
  const recent = d1.slice(0, Math.min(20, d1.length));
  const high = Math.max(...recent.map(c => c.high));
  const low = Math.min(...recent.map(c => c.low));
  const position = (price - low) / (high - low || 1);
  const zone = position > 0.618 ? 'premium' : position < 0.382 ? 'discount' : 'equilibrium';
  return { high, low, equilibrium: low + (high - low) / 2, zone, position: Math.round(position * 100) } as const;
}

export interface PairAnalysis {
  pair: string;
  price: number;
  asOf: Date;
  h4: { trend: Trend; strength: number };
  d1: { trend: Trend; strength: number };
  aligned: boolean;
  strength: number;
  orderBlocks: ReturnType<typeof detectOrderBlocks>;
  fvgs: ReturnType<typeof detectFairValueGaps>;
  liquidity: ReturnType<typeof detectLiquidity>;
  pd: ReturnType<typeof premiumDiscount>;
}

/** Full analysis for one pair from real hourly candles (newest first). */
export function analysePair(pair: string, h1: Candle[]): PairAnalysis {
  const h4 = aggregate(h1, 4);
  const d1 = aggregate(h1, 24);
  const price = h1[0]!.close;
  const h4Trend = calculateTrend(h4.slice(0, 100));
  const d1Trend = calculateTrend(d1.slice(0, 50));
  return {
    pair,
    price,
    asOf: h1[0]!.time,
    h4: h4Trend,
    d1: d1Trend,
    aligned: h4Trend.trend === d1Trend.trend,
    strength: Math.round((h4Trend.strength + d1Trend.strength) / 2),
    orderBlocks: detectOrderBlocks(h1, price),
    fvgs: detectFairValueGaps(h1, price),
    liquidity: detectLiquidity(h4),
    pd: premiumDiscount(d1, price)
  };
}

/**
 * The only direction the SMC rules (as given to the model) could accept for this pair, or null with
 * the reason. Checked BEFORE asking the AI, so pairs the rules would reject are never sent:
 *  - H4 and D1 trends must agree, and not be ranging
 *  - price must not sit at equilibrium (45-55% of the 20-day range)
 *  - BUY needs price in discount OR at a bullish order block (within AT_ZONE of it);
 *    SELL needs price in premium OR at a bearish order block
 */
export const AT_ZONE = 0.001;
const isAt = (price: number, zones: Zone[]) =>
  zones.some(z => price >= z.low * (1 - AT_ZONE) && price <= z.high * (1 + AT_ZONE));

export function qualifyingDirection(a: PairAnalysis): { direction: 'BUY' | 'SELL'; reason: string } | { direction: null; reason: string } {
  if (!a.aligned) return { direction: null, reason: `H4 ${a.h4.trend} vs D1 ${a.d1.trend}` };
  if (a.h4.trend === 'ranging') return { direction: null, reason: 'no trend' };
  if (a.pd && a.pd.position >= 45 && a.pd.position <= 55) return { direction: null, reason: 'price at equilibrium' };
  if (a.h4.trend === 'bullish') {
    if (a.pd?.zone === 'discount') return { direction: 'BUY', reason: 'bullish, price in discount' };
    if (isAt(a.price, a.orderBlocks.bullish)) return { direction: 'BUY', reason: 'bullish, at a bullish order block' };
    return { direction: null, reason: `bullish but price in ${a.pd?.zone ?? 'unknown zone'} with no bullish order block` };
  }
  if (a.pd?.zone === 'premium') return { direction: 'SELL', reason: 'bearish, price in premium' };
  if (isAt(a.price, a.orderBlocks.bearish)) return { direction: 'SELL', reason: 'bearish, at a bearish order block' };
  return { direction: null, reason: `bearish but price in ${a.pd?.zone ?? 'unknown zone'} with no bearish order block` };
}

/**
 * Setup score, ported from analyzeMarketWithSMC. The best pair needs at least the strategy's
 * minSetupScore (MIN_SETUP_SCORE by default).
 * A pair with no qualifying direction scores 0 (owner decision 2026-12-05: only ask the AI about
 * setups the rules could accept).
 */
export const MIN_SETUP_SCORE = 60;

export function scoreSetup(a: PairAnalysis) {
  if (!qualifyingDirection(a).direction) return 0;
  let score = a.strength * 0.5;
  if (a.aligned) score += 20;
  if (a.liquidity.recentSweep) score += 15;
  if (a.pd?.zone === 'discount' && a.h4.trend === 'bullish') score += 10;
  if (a.pd?.zone === 'premium' && a.h4.trend === 'bearish') score += 10;
  return Math.round(score * 10) / 10;
}

/**
 * Confidence adjustment, ported from validateSMCSignal: starts from the AI's confidence and
 * adds or removes points for confluence actually present in the data.
 */
/** Highest confidence shown to subscribers: no trade is certain (owner decision 2026-12-05). */
export const MAX_SHOWN_CONFIDENCE = 95;

/**
 * Only factors checked here, against the data, count toward the 3-factor minimum (owner decision
 * 2026-12-05). The AI's own list is not trusted: in testing it gave "SSL swept" as a reason to
 * SELL, though a sell-side sweep supports a BUY under the rules.
 */
export function confirmSetup(
  a: PairAnalysis,
  s: { direction: 'BUY' | 'SELL'; entry: number; ratio: number; confidence: number },
  t: { minConfidence: number; minFactors: number; maxShownConfidence: number } = { minConfidence: 85, minFactors: 3, maxShownConfidence: MAX_SHOWN_CONFIDENCE }
) {
  let confidence = s.confidence || 70;
  const factors: string[] = [];
  const add = (f: string) => {
    if (!factors.includes(f)) factors.push(f);
  };
  if (a.aligned) {
    confidence += 8;
    add('Structure Aligned');
  } else {
    confidence -= 10;
  }
  if (s.direction === 'BUY' && a.pd?.zone === 'discount') {
    confidence += 7;
    add('Discount Zone');
  } else if (s.direction === 'SELL' && a.pd?.zone === 'premium') {
    confidence += 7;
    add('Premium Zone');
  }
  if (a.liquidity.recentSweep && (a.liquidity.recentSweep === 'ssl_swept' ? 'BUY' : 'SELL') === s.direction) {
    confidence += 10;
    add('Liquidity Sweep');
  }
  const obs = s.direction === 'BUY' ? a.orderBlocks.bullish : a.orderBlocks.bearish;
  if (obs.some(ob => s.entry >= ob.low && s.entry <= ob.high)) {
    confidence += 8;
    add('At Order Block');
  }
  confidence += s.ratio >= 3 ? 5 : -5;
  const raw = Math.round(Math.max(0, Math.min(100, confidence)));
  return {
    /** what subscribers see */
    confidence: Math.min(raw, t.maxShownConfidence),
    rawConfidence: raw,
    /** verified in code only */
    factors,
    validated: raw >= t.minConfidence && factors.length >= t.minFactors
  };
}

import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import type { AiProposal, SignalAI } from '../../src/signals/gemini.js';
import { buildPrompt } from '../../src/signals/gemini.js';
import { runSignalJob } from '../../src/signals/job.js';
import { calculatePips, validateTradeLevels } from '../../src/signals/levels.js';
import { H1_CANDLES, isForexClosed, PAIRS, type MarketData } from '../../src/signals/marketData.js';
import {
  aggregate,
  analysePair,
  detectFairValueGaps,
  detectLiquidity,
  detectOrderBlocks,
  premiumDiscount,
  qualifyingDirection,
  scoreSetup,
  type Candle
} from '../../src/signals/smc.js';
import { TIPS } from '../../src/signals/tips.js';
import { createTestApp, createTestDb, TABLES } from './helpers.js';

const H = 3600e3;

/** n hourly candles ending at `end`, newest first; price(i) for i = 0 (oldest) .. n-1 (newest). */
function series(n: number, end: Date, price: (i: number) => number): Candle[] {
  const out: Candle[] = [];
  const last = Math.floor(end.getTime() / H) * H;
  for (let i = 0; i < n; i++) {
    const open = price(Math.max(0, i - 1));
    const close = price(i);
    out.push({
      time: new Date(last - (n - 1 - i) * H),
      open,
      close,
      high: Math.max(open, close) + 0.00005,
      low: Math.min(open, close) - 0.00005
    });
  }
  return out.reverse();
}

const flat = (n: number, end: Date) => series(n, end, () => 1.1);
const rising = (n: number, end: Date) => series(n, end, i => 1 + i * 0.0002);

/** An uptrend whose last two candles form a bullish order block at price: a BUY the rules allow. */
function risingWithBullishOB(n: number, end: Date): Candle[] {
  const c = rising(n, end);
  const p = c[2]!.close;
  c[1] = { ...c[1]!, open: p, close: p - 0.0001, high: p + 0.00005, low: p - 0.00015 }; // small bearish
  c[0] = { ...c[0]!, open: p - 0.0001, close: p + 0.0006, high: p + 0.00065, low: p - 0.00015 }; // strong bullish
  return c;
}

/**
 * A BUY with three things the code can confirm: aligned uptrend, price in discount, entry at a
 * bullish order block. One long upper wick 10 days back stretches the 20-day range so price sits
 * in its lower part; trends use closes, so they are unchanged.
 */
function buySetup(n: number, end: Date): Candle[] {
  const c = risingWithBullishOB(n, end);
  c[240] = { ...c[240]!, high: c[240]!.close + 0.3 };
  return c;
}

// ---------- pure analysis ----------

describe('SMC analysis on real candles', () => {
  const end = new Date('2026-12-04T12:00:00Z');

  it('builds H4 and D1 candles from hourly ones, aligned to UTC', () => {
    const h1 = series(8, new Date('2026-12-04T07:30:00Z'), i => 1 + i); // 00:00..07:00
    const h4 = aggregate(h1, 4);
    expect(h4).toHaveLength(2);
    expect(h4[0]).toMatchObject({ time: new Date('2026-12-04T04:00:00Z'), open: 1 + 3, close: 1 + 7 });
    expect(h4[1]).toMatchObject({ time: new Date('2026-12-04T00:00:00Z'), open: 1, close: 1 + 3 });
    expect(h4[0]!.high).toBe(Math.max(...h1.slice(0, 4).map(c => c.high)));
    expect(aggregate(h1, 24)).toHaveLength(1);
  });

  it('invents nothing when no zones exist (the old code made up order blocks, gaps and liquidity)', () => {
    const h1 = flat(300, end);
    expect(detectOrderBlocks(h1, 1.1)).toEqual({ bullish: [], bearish: [] });
    expect(detectFairValueGaps(h1, 1.1)).toEqual({ bullish: [], bearish: [] });
    const liq = detectLiquidity(aggregate(h1, 4));
    expect(liq.recentSweep).toBeNull();
    expect(buildPrompt(analysePair('EUR/USD', h1))).toContain('none found near price');
  });

  it('finds a bullish order block: last bearish candle before a strong bullish one', () => {
    const t = (h: number) => new Date(end.getTime() - h * H);
    const base = flat(20, t(3)).map(c => ({ ...c }));
    const h1: Candle[] = [
      { time: t(0), open: 1.1, high: 1.1012, low: 1.0999, close: 1.101 }, // strong bullish
      { time: t(1), open: 1.1002, high: 1.1003, low: 1.0997, close: 1.0998 }, // small bearish = OB
      ...base
    ];
    const obs = detectOrderBlocks(h1, 1.101);
    expect(obs.bullish[0]).toMatchObject({ low: 1.0997, high: 1.1002 });
  });

  it('finds a bullish fair value gap near price', () => {
    const t = (h: number) => new Date(end.getTime() - h * H);
    const h1: Candle[] = [
      { time: t(0), open: 1.1012, high: 1.1015, low: 1.1008, close: 1.1013 },
      { time: t(1), open: 1.0999, high: 1.1012, low: 1.0998, close: 1.1011 },
      { time: t(2), open: 1.0995, high: 1.1, low: 1.0994, close: 1.0999 },
      ...flat(20, t(3))
    ];
    expect(detectFairValueGaps(h1, 1.1013).bullish[0]).toMatchObject({ low: 1.1, high: 1.1008 });
  });

  it('does not qualify a buy at the top of the range (premium) without an order block', () => {
    const a = analysePair('EUR/USD', rising(H1_CANDLES, end).filter(c => !isForexClosed(c.time)));
    expect(a.h4.trend).toBe('bullish');
    expect(a.d1.trend).toBe('bullish');
    expect(a.aligned).toBe(true);
    expect(premiumDiscount(aggregate(rising(H1_CANDLES, end), 24), a.price)?.zone).toBe('premium');
    expect(qualifyingDirection(a)).toMatchObject({ direction: null, reason: expect.stringMatching(/premium/) });
    expect(scoreSetup(a)).toBe(0);
  });

  it('qualifies a buy in an uptrend at a bullish order block, and says so in the prompt', () => {
    const a = analysePair('EUR/USD', risingWithBullishOB(H1_CANDLES, end).filter(c => !isForexClosed(c.time)));
    expect(qualifyingDirection(a)).toMatchObject({ direction: 'BUY', reason: expect.stringMatching(/order block/) });
    expect(scoreSetup(a)).toBeGreaterThanOrEqual(60);
    expect(buildPrompt(a)).toContain('Only a BUY can qualify');
  });

  it('does not qualify mixed timeframes or equilibrium', () => {
    const base = analysePair('EUR/USD', risingWithBullishOB(H1_CANDLES, end));
    expect(qualifyingDirection({ ...base, aligned: false }).direction).toBeNull();
    expect(qualifyingDirection({ ...base, pd: { ...base.pd!, position: 50 } }).direction).toBeNull();
  });

  it('computes pips per instrument and R:R from prices', () => {
    expect(calculatePips('EUR/USD', 1.08, 1.0750)).toBe(50);
    expect(calculatePips('USD/JPY', 150, 149.5)).toBe(50);
    expect(validateTradeLevels({ pair: 'eur/usd', direction: 'buy', entry: 1.08, stopLoss: 1.075, takeProfit: 1.095 }).riskReward).toBe('1:3');
  });
});

// ---------- the job ----------

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;

beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});

let candleSet: (now: Date) => Record<string, Candle[]>;
let proposal: (price: number) => AiProposal | null;
let aiCalls: number;

beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  t = createTestApp(db);
  t.advance(-2 * 864e5); // helper clock is Saturday 12:00 UTC; run on Thursday when the market is open
  aiCalls = 0;
  // EUR/USD trends up; the other pairs are flat
  candleSet = now => Object.fromEntries(PAIRS.map(p => [p, p === 'EUR/USD' ? buySetup(H1_CANDLES, now) : flat(H1_CANDLES, now)]));
  proposal = price => ({
    pair: 'EUR/USD', direction: 'BUY', entry: price, stopLoss: price - 0.002, takeProfit: price + 0.007,
    confidence: 88, insight: 'Aligned bullish structure; buying the pullback.', smcFactors: ['Bullish Structure', 'Order Block']
  });
  const marketData: MarketData = { hourly: async () => candleSet(t.deps.now()) };
  const ai: SignalAI = {
    model: 'fake-model',
    propose: async a => {
      aiCalls++;
      // enter at the top of the bullish order block, as the rules ask
      return proposal(a.orderBlocks.bullish[0]?.high ?? a.price);
    }
  };
  t.deps.marketData = marketData;
  t.deps.ai = ai;
  t.deps.cronSecret = 'cron-test-secret';
  // subscribers
  const [premium] = await db.insert(schema.users).values({ email: 'premium@example.com' }).returning();
  await db.insert(schema.subscriptions).values({
    userId: premium!.id, plan: 'premium', billing: 'monthly', expiresAt: new Date(t.deps.now().getTime() + 30 * 864e5)
  });
  await db.insert(schema.users).values({ email: 'free@example.com' });
});

const signalRows = () => db.select().from(schema.signals);

describe('signal job', () => {
  it('publishes a confirmed setup, saves its analysis and emails subscribers', async () => {
    const r = await runSignalJob(t.deps);
    expect(r).toMatchObject({ outcome: 'published', pair: 'EUR/USD', direction: 'BUY' });
    const [s] = await signalRows();
    expect(s).toMatchObject({ type: 'signal', generator: 'smc', status: 'live' });
    expect(s!.analysis).toMatchObject({ model: 'fake-model', riskReward: '1:3.5' });
    expect((s!.analysis as { factors: string[] }).factors).toContain('Structure Aligned');
    expect(t.outbox.map(m => m.to).sort()).toEqual(['free@example.com', 'premium@example.com']);
  });

  it('waits 4 hours between signals', async () => {
    await runSignalJob(t.deps);
    t.advance(3 * 3600e3);
    expect(await runSignalJob(t.deps)).toEqual({ outcome: 'recent_signal' });
  });

  it('runs one job at a time', async () => {
    const [a, b] = await Promise.all([runSignalJob(t.deps), runSignalJob(t.deps)]);
    expect([a.outcome, b.outcome]).toContain('locked');
  });

  it('skips stale data (market closed) and sends one tip that day, not one per run', async () => {
    candleSet = now => Object.fromEntries(PAIRS.map(p => [p, rising(H1_CANDLES, new Date(now.getTime() - 5 * 3600e3))]));
    const first = await runSignalJob(t.deps);
    expect(first).toMatchObject({ outcome: 'market_closed', tip: { title: expect.any(String) } });
    expect(aiCalls).toBe(0);
    t.advance(11 * 60e3); // past the 10-minute job lock
    const second = await runSignalJob(t.deps);
    expect(second).toMatchObject({ outcome: 'market_closed', tip: null });
    const rows = await signalRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'tip', status: 'educational' });
    expect(TIPS.map(x => x.title)).toContain(rows[0]!.title);
  });

  it('does not run while forex is closed for the weekend', async () => {
    t.advance(2 * 864e5); // Saturday
    const r = await runSignalJob(t.deps);
    expect(r).toMatchObject({ outcome: 'market_closed', reason: 'weekend' });
    expect(aiCalls).toBe(0);
  });

  it('leaves weekend quotes out of the analysis', async () => {
    // Weekend candles carry an absurd price; if any reached the analysis, the D1 range would show it.
    const raw = risingWithBullishOB(H1_CANDLES, t.deps.now()).map(c =>
      isForexClosed(c.time) ? { ...c, open: 5, high: 5, low: 5, close: 5 } : c
    );
    expect(raw.some(c => c.high === 5)).toBe(true);
    candleSet = () => Object.fromEntries(PAIRS.map(p => [p, raw]));
    let highestSeen = 0;
    t.deps.ai = {
      model: 'spy',
      propose: async a => {
        highestSeen = Math.max(a.pd?.high ?? 0, ...a.orderBlocks.bullish.map(z => z.high));
        return null;
      }
    };
    await runSignalJob(t.deps);
    expect(highestSeen).toBeGreaterThan(0);
    expect(highestSeen).toBeLessThan(2);
  });

  it('knows forex hours', () => {
    expect(isForexClosed(new Date('2026-12-04T20:59:00Z'))).toBe(false); // Fri
    expect(isForexClosed(new Date('2026-12-04T21:00:00Z'))).toBe(true);
    expect(isForexClosed(new Date('2026-12-05T12:00:00Z'))).toBe(true); // Sat
    expect(isForexClosed(new Date('2026-12-06T21:59:00Z'))).toBe(true); // Sun
    expect(isForexClosed(new Date('2026-12-06T22:00:00Z'))).toBe(false);
  });

  it('does not ask the AI when no pair has a setup', async () => {
    candleSet = now => Object.fromEntries(PAIRS.map(p => [p, flat(H1_CANDLES, now)]));
    expect(await runSignalJob(t.deps)).toMatchObject({ outcome: 'no_setup' });
    expect(aiCalls).toBe(0);
  });

  it('records a failing AI as a failed run instead of crashing', async () => {
    t.deps.ai = { model: 'down', propose: async () => { throw new Error('Gemini 503: high demand'); } };
    expect(await runSignalJob(t.deps)).toMatchObject({ outcome: 'failed', stage: 'ai', reason: expect.stringMatching(/503/) });
    const [log] = await db.select().from(schema.auditLog);
    expect(log!.details).toMatchObject({ outcome: 'failed', stage: 'ai' });
    expect(await signalRows()).toHaveLength(0);
  });

  it('records failing market data as a failed run', async () => {
    t.deps.marketData = { hourly: async () => { throw new Error('Twelve Data error: 429'); } };
    expect(await runSignalJob(t.deps)).toMatchObject({ outcome: 'failed', stage: 'market_data' });
  });

  it('records the AI declining', async () => {
    proposal = () => null;
    expect(await runSignalJob(t.deps)).toMatchObject({ outcome: 'ai_declined' });
  });

  it('rejects a stop loss on the wrong side', async () => {
    proposal = price => ({ ...base(price), stopLoss: price + 0.002 });
    expect(await runSignalJob(t.deps)).toMatchObject({ outcome: 'rejected', reason: expect.stringMatching(/SL < entry < TP/) });
    expect((await signalRows()).filter(s => s.type === 'signal')).toHaveLength(0);
  });

  it('rejects a trade against the qualifying direction', async () => {
    proposal = price => ({ ...base(price), direction: 'SELL', stopLoss: price + 0.002, takeProfit: price - 0.007 });
    expect(await runSignalJob(t.deps)).toMatchObject({ outcome: 'rejected', reason: expect.stringMatching(/only BUY qualifies/) });
  });

  it('rejects an entry far from the live price', async () => {
    proposal = price => ({ ...base(price), entry: price * 0.99, stopLoss: price * 0.985, takeProfit: price * 1.01 });
    expect(await runSignalJob(t.deps)).toMatchObject({ outcome: 'rejected', reason: expect.stringMatching(/from price/) });
  });

  it('rejects a proposal for a different pair than the one analysed', async () => {
    proposal = price => ({ ...base(price), pair: 'GBP/USD' });
    expect(await runSignalJob(t.deps)).toMatchObject({ outcome: 'rejected', reason: expect.stringMatching(/asked about EUR\/USD/) });
  });

  it('rejects low confidence after the re-check', async () => {
    proposal = price => ({ ...base(price), confidence: 40, smcFactors: [] });
    expect(await runSignalJob(t.deps)).toMatchObject({ outcome: 'rejected', reason: expect.stringMatching(/below 85/) });
  });

  it('never shows more than 95% confidence, keeping the raw figure for audit', async () => {
    proposal = price => ({ ...base(price), confidence: 99 });
    expect(await runSignalJob(t.deps)).toMatchObject({ outcome: 'published', confidence: 95 });
    const [s] = await signalRows();
    expect(s!.confidence).toBe(95);
    expect(s!.analysis).toMatchObject({ rawConfidence: 100, factors: ['Structure Aligned', 'Discount Zone', 'At Order Block'] });
  });

  it("counts only factors the code verified, not the AI's own list", async () => {
    // same uptrend but price in premium: only "Structure Aligned" and "At Order Block" verify
    candleSet = now => Object.fromEntries(PAIRS.map(p => [p, p === 'EUR/USD' ? risingWithBullishOB(H1_CANDLES, now) : flat(H1_CANDLES, now)]));
    proposal = price => ({ ...base(price), confidence: 95, smcFactors: ['Liquidity Sweep', 'Discount Zone', 'FVG', 'Momentum'] });
    const r = await runSignalJob(t.deps);
    expect(r).toMatchObject({ outcome: 'rejected', reason: expect.stringMatching(/2 verified factors \(Structure Aligned, At Order Block\)/) });
  });

  it('logs every run', async () => {
    await runSignalJob(t.deps);
    const [log] = await db.select().from(schema.auditLog);
    expect(log).toMatchObject({ action: 'signal_job', details: { outcome: 'published', pair: 'EUR/USD' } });
  });

  it('reports not_configured without market data or AI', async () => {
    t.deps.ai = undefined;
    expect(await runSignalJob(t.deps)).toEqual({ outcome: 'not_configured' });
  });
});

const base = (price: number): AiProposal => ({
  pair: 'EUR/USD', direction: 'BUY', entry: price, stopLoss: price - 0.002, takeProfit: price + 0.007,
  confidence: 88, insight: 'x', smcFactors: ['Bullish Structure', 'Order Block']
});

describe('cron endpoint', () => {
  it('requires the cron secret', async () => {
    expect((await t.call('/cron/signals')).status).toBe(401);
    const wrong = await t.app.request('/api/v2/cron/signals', { headers: { Authorization: 'Bearer nope' } });
    expect(wrong.status).toBe(401);
    expect(await signalRows()).toHaveLength(0);
  });

  it('runs the job for the scheduler', async () => {
    const res = await t.app.request('/api/v2/cron/signals', { headers: { Authorization: 'Bearer cron-test-secret' } });
    expect(await res.json()).toMatchObject({ ok: true, outcome: 'published' });
  });

  it('is off until CRON_SECRET is set', async () => {
    t.deps.cronSecret = undefined;
    expect((await t.call('/cron/signals')).status).toBe(503);
  });
});

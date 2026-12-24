import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { createTestApp, createTestDb, sessionCookie, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
const HOUR = 3600_000;

beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});
beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  t = createTestApp(db);
});

async function login(email: string, premium: boolean) {
  await t.call('/auth/signup', { body: { email, name: 'Ama', phone: '0241234567' } });
  const cookie = sessionCookie(await t.call('/auth/verify-code', { body: { email, code: t.lastCode() } }))!;
  if (premium) {
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
    await db
      .update(schema.subscriptions)
      .set({ plan: 'premium', billing: 'monthly', expiresAt: new Date(t.deps.now().getTime() + 30 * 24 * HOUR) })
      .where(eq(schema.subscriptions.userId, u!.id));
  }
  return cookie;
}

async function seed() {
  const [rep] = await db.insert(schema.grokReports).values({ analysis: [], proposed: 4, accepted: 3 }).returning();
  const at = (h: number) => new Date(t.deps.now().getTime() - h * HOUR);
  const base = { reportId: rep!.id, source: 'grok_bot' };
  await db.insert(schema.shadowSignals).values([
    // won: SELL 150.05 -> 149.05, stop 150.55 => +2 R
    { ...base, pair: 'USD/JPY', direction: 'SELL', entry: '150.05', stopLoss: '150.55', takeProfit: '149.05', confidence: 66, reason: 'Grok Bot sees BoJ talk.', status: 'closed', result: 'tp_hit', exitPrice: '149.05', pips: '100.0', closedAt: at(1), createdAt: at(30) },
    // lost: BUY 1.1 -> 1.099, stop 1.099 => -1 R
    { ...base, pair: 'EUR/USD', direction: 'BUY', entry: '1.1000', stopLoss: '1.0990', takeProfit: '1.1030', confidence: 70, reason: 'Pullback held.', status: 'closed', result: 'sl_hit', exitPrice: '1.0990', pips: '-10.0', closedAt: at(2), createdAt: at(20) },
    { ...base, pair: 'GBP/USD', direction: 'BUY', entry: '1.2700', stopLoss: '1.2650', takeProfit: '1.2800', confidence: 61, reason: 'Open idea.', status: 'open', createdAt: at(3) },
    { ...base, pair: 'AUD/USD', direction: 'BUY', entry: '0.7000', stopLoss: '0.6900', takeProfit: '0.7200', confidence: 50, reason: 'Too far.', status: 'rejected', rejectReason: 'Entry 0.7 is 0.80% from the price 0.6944; the limit is 0.3%.', createdAt: at(4) },
    // a rejected one already scored: what would have happened
    { ...base, pair: 'USD/CAD', direction: 'SELL', entry: '1.3600', stopLoss: '1.3620', takeProfit: '1.3560', confidence: 58, reason: 'Grok sees oil up.', status: 'rejected', rejectReason: 'A shadow trade on USD/CAD is still open.', result: 'tp_hit', exitPrice: '1.3560', pips: '40.0', closedAt: at(2), createdAt: at(10) }
  ] as never);
}

describe('research trades for members', () => {
  it('Premium sees tracked research trades with their own results; rejected ones and the source stay out', async () => {
    await seed();
    const cookie = await login('ama@example.com', true);
    const r = (await (await t.call('/research', { cookie })).json()) as {
      premium: boolean;
      stats: Record<string, number | null>;
      trades: Array<Record<string, unknown>>;
    };
    expect(r.premium).toBe(true);
    expect(r.stats).toMatchObject({ open: 1, closed: 2, takeProfit: 1, stopLoss: 1, otherClosed: 0, winRate: 50, netR: 1 });
    expect(r.trades.map(x => x.pair)).toEqual(['GBP/USD', 'EUR/USD', 'USD/JPY']);
    expect(r.trades.find(x => x.pair === 'USD/JPY')).toMatchObject({ result: 'tp_hit', pips: 100, r: 2, note: 'our research sees BoJ talk.' });
    expect(JSON.stringify(r).toLowerCase()).not.toContain('grok');
    expect(r.trades[0]).not.toHaveProperty('source');
  });

  it('shows rejected ones apart, with the reason in plain words and what would have happened', async () => {
    await seed();
    const cookie = await login('ama@example.com', true);
    const r = (await (await t.call('/research', { cookie })).json()) as {
      rejectedStats: Record<string, number | null>;
      rejected: Array<Record<string, unknown>>;
    };
    expect(r.rejectedStats).toMatchObject({ total: 2, closed: 1, takeProfit: 1, winRate: 100, netR: 2 });
    expect(r.rejected.map(x => x.pair)).toEqual(['AUD/USD', 'USD/CAD']);
    expect(r.rejected[0]).toMatchObject({ why: 'Its entry was too far from the price (0.80% away; the limit is 0.3%).', result: null });
    expect(r.rejected[1]).toMatchObject({ why: 'Another research trade on USD/CAD was already running.', result: 'tp_hit', r: 2 });
    expect(JSON.stringify(r).toLowerCase()).not.toContain('grok');
    expect(JSON.stringify(r)).not.toContain('shadow');
  });

  it('the hourly tracker scores rejected trades too, and gives older ones an order type from the next price', async () => {
    const [rep] = await db.insert(schema.grokReports).values({ analysis: [], proposed: 1, accepted: 0 }).returning();
    const sent = new Date('2026-12-07T08:00:00Z');
    t.deps.now = () => new Date('2026-12-07T12:00:00Z');
    const [row] = await db
      .insert(schema.shadowSignals)
      .values({ reportId: rep!.id, source: 'grok_bot', pair: 'EUR/USD', direction: 'BUY', entry: '1.1000', stopLoss: '1.0990', takeProfit: '1.1030', reason: 'x', status: 'rejected', rejectReason: 'A shadow trade on EUR/USD is still open.', createdAt: sent } as never)
      .returning();
    const c = (h: number, high: number, low: number, open: number) => ({ time: new Date(sent.getTime() + h * HOUR), open, high, low, close: (high + low) / 2 });
    // opens at 1.1005 (above the entry: a buy limit), dips to fill, then reaches the take profit
    t.deps.marketData = { hourly: async () => ({ 'EUR/USD': [c(0, 1.1008, 1.1002, 1.1005), c(1, 1.1004, 1.0996, 1.1003), c(2, 1.1032, 1.1001, 1.1002)] }) };
    const { runOutcomeTracker } = await import('../../src/signals/outcomes.js');
    expect(await runOutcomeTracker(t.deps)).toMatchObject({ outcome: 'done', shadow: { closed: 1 } });
    const [after] = await db.select().from(schema.shadowSignals).where(eq(schema.shadowSignals.id, row!.id));
    expect(after).toMatchObject({ status: 'rejected', orderType: 'buy_limit', result: 'tp_hit', pips: '30.0' });
  });

  it('Free members get no trades, just the Premium flag; logged-out callers are refused', async () => {
    await seed();
    const cookie = await login('kofi@example.com', false);
    expect(await (await t.call('/research', { cookie })).json()).toEqual({ ok: true, premium: false });
    expect((await t.call('/research')).status).toBe(401);
  });

  it('is empty before any research trade exists', async () => {
    const cookie = await login('ama@example.com', true);
    const r = (await (await t.call('/research', { cookie })).json()) as { stats: Record<string, unknown>; trades: unknown[] };
    expect(r.trades).toEqual([]);
    expect(r.stats).toMatchObject({ open: 0, closed: 0, winRate: null, netR: 0, since: null });
  });
});

describe('order status on member signals', () => {
  it('a new signal says how to place it and whether it is still valid', async () => {
    const cookie = await login('ama@example.com', true);
    const now = t.deps.now();
    await db.insert(schema.signals).values([
      { type: 'signal', pair: 'EUR/USD', direction: 'BUY', entry: '1.1000', stopLoss: '1.0990', takeProfit: '1.1030', generator: 'smc', status: 'live', orderType: 'buy_limit', refPrice: '1.1006', validUntil: new Date(now.getTime() + 20 * HOUR), createdAt: new Date(now.getTime() - HOUR) },
      // sent before order types: no status
      { type: 'signal', pair: 'GBP/USD', direction: 'SELL', entry: '1.2700', stopLoss: '1.2720', takeProfit: '1.2650', generator: 'smc', status: 'live', createdAt: new Date(now.getTime() - 2 * HOUR) }
    ] as never);
    const r = (await (await t.call('/signals', { cookie })).json()) as { signals: Array<Record<string, unknown>> };
    expect(r.signals[0]).toMatchObject({ pair: 'EUR/USD', orderType: 'buy_limit', order: { state: 'waiting' } });
    expect(r.signals[1]).toMatchObject({ pair: 'GBP/USD', orderType: null, order: null });
  });
});

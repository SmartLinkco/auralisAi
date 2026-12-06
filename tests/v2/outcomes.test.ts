import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { decideOutcome, MAX_OPEN_HOURS, runOutcomeTracker, type OpenSignal } from '../../src/signals/outcomes.js';
import type { Candle } from '../../src/signals/smc.js';
import { createTestApp, createTestDb, TABLES } from './helpers.js';

const H = 3600e3;
const MON = new Date('2026-12-07T08:00:00Z'); // a Monday, market open
const candle = (hoursAfterMon: number, high: number, low: number, close = (high + low) / 2): Candle => ({
  time: new Date(MON.getTime() + hoursAfterMon * H), open: close, high, low, close
});
const sell: OpenSignal = { id: 's', pair: 'EUR/JPY', direction: 'SELL', entry: 174.0, stopLoss: 174.1, takeProfit: 173.5, createdAt: MON };
const buy: OpenSignal = { id: 'b', pair: 'EUR/USD', direction: 'BUY', entry: 1.1, stopLoss: 1.099, takeProfit: 1.103, createdAt: MON };
const at = (h: number) => new Date(MON.getTime() + h * H);

describe('decideOutcome', () => {
  it('take profit first: a SELL whose low reaches TP wins, with positive pips', () => {
    const o = decideOutcome(sell, [candle(0, 174.05, 173.9), candle(1, 173.95, 173.45)], at(5));
    expect(o).toMatchObject({ result: 'tp_hit', exitPrice: 173.5, pips: 50, closedAt: at(2) });
  });

  it('stop loss first: a BUY whose low reaches SL loses, with negative pips', () => {
    const o = decideOutcome(buy, [candle(0, 1.1005, 1.0995), candle(1, 1.1008, 1.0989)], at(5));
    expect(o).toMatchObject({ result: 'sl_hit', exitPrice: 1.099, pips: -10 });
  });

  it('a candle reaching both counts as the stop loss (cautious reading)', () => {
    expect(decideOutcome(sell, [candle(0, 174.2, 173.4)], at(5))).toMatchObject({ result: 'sl_hit', pips: -10 });
  });

  it('ignores candles from before publication and candles not yet closed', () => {
    const before = candle(-1, 175, 173); // would hit both, but started before the signal
    const forming = candle(3, 174.05, 173.4); // reaches TP but closes at hour 4
    expect(decideOutcome(sell, [before, forming], at(3.5))).toBeNull();
    expect(decideOutcome(sell, [before, forming], at(4))).toMatchObject({ result: 'tp_hit' });
  });

  it('expires after the limit at the last close, with signed pips', () => {
    const cs = Array.from({ length: MAX_OPEN_HOURS }, (_, h) => candle(h, 174.05, 173.9, 173.8));
    expect(decideOutcome(sell, cs, at(MAX_OPEN_HOURS - 1))).toBeNull();
    expect(decideOutcome(sell, cs, at(MAX_OPEN_HOURS))).toMatchObject({ result: 'expired', exitPrice: 173.8, pips: 20, closedAt: at(MAX_OPEN_HOURS) });
  });
});

describe('runOutcomeTracker', () => {
  let client: PGlite;
  let db: Db;
  let t: ReturnType<typeof createTestApp>;
  let fetched: string[][];
  let candles: Record<string, Candle[]>;

  beforeAll(async () => {
    const test = await createTestDb();
    client = test.client;
    db = test.db as unknown as Db;
  });
  beforeEach(async () => {
    await client.exec(`truncate ${TABLES} restart identity cascade`);
    t = createTestApp(db);
    t.deps.now = () => at(6);
    fetched = [];
    candles = {};
    t.deps.marketData = { hourly: async pairs => { fetched.push([...pairs]); return candles; } };
  });

  const add = async (over: Partial<typeof schema.signals.$inferInsert>) =>
    (await db.insert(schema.signals).values({
      type: 'signal', pair: 'EUR/JPY', direction: 'SELL', entry: '174', stopLoss: '174.1', takeProfit: '173.5',
      confidence: 90, insight: 'x', generator: 'test', status: 'live', createdAt: MON, ...over
    }).returning())[0]!;

  it('records the outcome, closes the signal, and fetches only pairs with open signals', async () => {
    const s = await add({});
    await add({ pair: 'GBP/USD', status: 'rejected' });
    await add({ type: 'tip', pair: null, direction: null, entry: null, stopLoss: null, takeProfit: null, title: 't', status: 'live' });
    candles = { 'EUR/JPY': [candle(1, 173.95, 173.45)] };
    const r = await runOutcomeTracker(t.deps);
    expect(r).toMatchObject({ outcome: 'done', checked: 1, stillOpen: 0, closed: [{ signalId: s.id, result: 'tp_hit', pips: 50 }] });
    expect(fetched).toEqual([['EUR/JPY']]);
    expect((await db.select().from(schema.signals).where(eq(schema.signals.id, s.id)))[0]!.status).toBe('closed');
    expect(await db.select().from(schema.signalOutcomes)).toMatchObject([{ signalId: s.id, result: 'tp_hit', pips: '50.0' }]);

    // closed signals are not checked again
    expect(await runOutcomeTracker(t.deps)).toMatchObject({ outcome: 'skipped', reason: 'no open signals' });
  });

  it('leaves a signal open when its pair returned no candles', async () => {
    await add({});
    expect(await runOutcomeTracker(t.deps)).toMatchObject({ outcome: 'done', closed: [], stillOpen: 1 });
  });

  it('skips while forex is closed unless an expiry is due', async () => {
    await add({});
    t.deps.now = () => new Date('2026-12-12T12:00:00Z'); // Saturday, 5+ days later: expiry due
    candles = { 'EUR/JPY': [candle(0, 174.05, 173.9, 173.9)] };
    expect(await runOutcomeTracker(t.deps)).toMatchObject({ outcome: 'done', closed: [{ result: 'expired' }] });

    await client.exec(`truncate ${TABLES} restart identity cascade`);
    await add({ createdAt: new Date('2026-12-11T10:00:00Z') });
    t.deps.now = () => new Date('2026-12-12T12:00:00Z');
    expect(await runOutcomeTracker(t.deps)).toMatchObject({ outcome: 'skipped', reason: 'forex market closed' });
  });

  it('alerts and stays open when prices cannot be fetched', async () => {
    await add({});
    t.deps.marketData = { hourly: async () => { throw new Error('Twelve Data error: 429'); } };
    expect(await runOutcomeTracker(t.deps)).toMatchObject({ outcome: 'failed' });
    expect(t.alerts[0]).toMatchObject({ kind: 'outcome_tracker_failed' });
    expect(await db.select().from(schema.signalOutcomes)).toHaveLength(0);
  });

  it('the cron route needs the cron secret', async () => {
    t.deps.cronSecret = 'cs';
    const { createApp } = await import('../../src/app.js');
    const app = createApp(t.deps);
    expect((await app.request('/api/v2/cron/outcomes', { method: 'POST' })).status).toBe(401);
    const ok = await app.request('/api/v2/cron/outcomes', { method: 'POST', headers: { Authorization: 'Bearer cs' } });
    expect(await ok.json()).toMatchObject({ ok: true, outcome: 'skipped' });
  });
});

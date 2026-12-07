import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { setSetting } from '../../src/lib/settings.js';
import { runSignalJob } from '../../src/signals/job.js';
import { getStrategy, STRATEGY_DEFAULTS } from '../../src/signals/strategy.js';
import { loginAdmin, makeAdmin } from './adminHelpers.js';
import { createTestApp, createTestDb, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
const DAY = 864e5;

beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});

beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  t = createTestApp(db);
  t.advance(2 * DAY); // Monday, market open
});

const { version: _v, ...DEFAULT_VALUES } = STRATEGY_DEFAULTS;

async function as(role: 'owner' | 'analyst' | 'support' | 'finance' | 'viewer') {
  await makeAdmin(db, `${role}@team.test`, role);
  return loginAdmin(t, `${role}@team.test`);
}

describe('strategy settings', () => {
  it('defaults are the values the job shipped with', async () => {
    expect(await getStrategy(db)).toEqual({
      version: 0,
      pairs: ['EUR/USD', 'GBP/USD', 'USD/JPY', 'GBP/JPY', 'AUD/USD', 'USD/CAD', 'EUR/JPY', 'AUD/JPY'],
      minSetupScore: 60,
      minConfidence: 85,
      minFactors: 3,
      minRiskReward: 1,
      maxEntryDistancePct: 0.3,
      maxShownConfidence: 95,
      signalGapHours: 4
    });
  });

  it('analyst changes it with a reason and fresh code; versioned and audited', async () => {
    const a = await as('analyst');
    const res = await t.call('/admin/strategy', { cookie: a.cookie, method: 'PUT', body: { ...DEFAULT_VALUES, minConfidence: 88, pairs: ['EUR/USD', 'GBP/USD'], reason: 'Tighten after a losing week' } });
    expect(res.status).toBe(200);
    const s = await getStrategy(db);
    expect(s).toMatchObject({ version: 1, minConfidence: 88, pairs: ['EUR/USD', 'GBP/USD'] });
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'admin.strategy_changed'));
    expect(log!.details).toMatchObject({ version: 1, changed: ['pairs', 'minConfidence'], before: { minConfidence: 85 }, after: { minConfidence: 88 } });
  });

  it('refuses values outside the hard limits', async () => {
    const a = await as('analyst');
    const put = (over: object) => t.call('/admin/strategy', { cookie: a.cookie, method: 'PUT', body: { ...DEFAULT_VALUES, ...over, reason: 'Testing the limits' } });
    for (const bad of [{ minConfidence: 60 }, { minRiskReward: 0.5 }, { minFactors: 1 }, { maxEntryDistancePct: 2 }, { pairs: [] }, { pairs: ['XAU/USD'] }, { maxShownConfidence: 100 }, { extra: 1 }]) {
      expect([JSON.stringify(bad), (await put(bad)).status]).toEqual([JSON.stringify(bad), 400]);
    }
    expect((await getStrategy(db)).version).toBe(0);
  });

  it('needs a reason, a change, and a fresh code; support and viewer cannot', async () => {
    const a = await as('analyst');
    expect((await t.call('/admin/strategy', { cookie: a.cookie, method: 'PUT', body: { ...DEFAULT_VALUES, minConfidence: 90 } })).status).toBe(400);
    expect((await t.call('/admin/strategy', { cookie: a.cookie, method: 'PUT', body: { ...DEFAULT_VALUES, reason: 'No change here' } })).status).toBe(400);
    t.advance(6 * 60_000);
    const r = await t.call('/admin/strategy', { cookie: a.cookie, method: 'PUT', body: { ...DEFAULT_VALUES, minConfidence: 90, reason: 'Tighten things' } });
    expect(((await r.json()) as { error: string }).error).toBe('step_up_required');
    const sup = await as('support');
    expect((await t.call('/admin/strategy', { cookie: sup.cookie, method: 'PUT', body: { ...DEFAULT_VALUES, minConfidence: 90, reason: 'Tighten things' } })).status).toBe(403);
    const v = await as('viewer');
    expect((await t.call('/admin/strategy', { cookie: v.cookie, method: 'PUT', body: { ...DEFAULT_VALUES, minConfidence: 90, reason: 'Tighten things' } })).status).toBe(403);
    expect((await t.call('/admin/strategy', { cookie: v.cookie })).status).toBe(200);
  });

  it('a stored value outside the limits is ignored: the defaults apply', async () => {
    await setSetting(db, 'strategy', { version: 7, ...DEFAULT_VALUES, minConfidence: 10 }, null, t.deps.now());
    expect(await getStrategy(db)).toEqual(STRATEGY_DEFAULTS);
  });

  it('the hourly job analyses only the enabled pairs and records the version', async () => {
    await setSetting(db, 'strategy', { version: 3, ...DEFAULT_VALUES, pairs: ['USD/JPY'] }, null, t.deps.now());
    let asked: readonly string[] = [];
    t.deps.marketData = { hourly: async pairs => ((asked = pairs), {}) };
    t.deps.ai = { model: 'x', propose: async () => null };
    await runSignalJob(t.deps);
    expect(asked).toEqual(['USD/JPY']);
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'signal_job'));
    expect(log!.details).toMatchObject({ strategyVersion: 3 });
  });

  it('manual signals follow the minimum R:R', async () => {
    await setSetting(db, 'strategy', { version: 1, ...DEFAULT_VALUES, minRiskReward: 2 }, null, t.deps.now());
    t.deps.marketData = { hourly: async pairs => Object.fromEntries(pairs.map(p => [p, [{ time: t.deps.now(), open: 1.1, high: 1.1, low: 1.1, close: 1.1 }]])) };
    const a = await as('analyst');
    const r = await t.call('/admin/publish/preview', {
      cookie: a.cookie,
      body: { type: 'signal', pair: 'EUR/USD', direction: 'BUY', entry: 1.1, stopLoss: 1.098, takeProfit: 1.103, insight: 'Order block retest after structure break.' }
    });
    expect(((await r.json()) as { message: string }).message).toMatch(/below 1:2/);
  });
});

describe('track record', () => {
  async function closed(pair: string, generator: string, result: 'tp_hit' | 'sl_hit' | 'expired' | 'cancelled' | 'not_filled', pips: number | null, daysAgo: number) {
    const at = new Date(t.deps.now().getTime() - daysAgo * DAY);
    const [s] = await db
      .insert(schema.signals)
      .values({ type: 'signal', pair, direction: 'BUY', entry: '1.1', stopLoss: '1.09', takeProfit: '1.12', confidence: 88, generator, status: 'closed', createdAt: at, analysis: { strategyVersion: 2 } })
      .returning();
    await db.insert(schema.signalOutcomes).values({ signalId: s!.id, result, pips: pips === null ? null : String(pips), closedAt: at });
  }

  beforeEach(async () => {
    await closed('EUR/USD', 'smc', 'tp_hit', 40, 1);
    await closed('EUR/USD', 'smc', 'sl_hit', -20, 2);
    await closed('GBP/USD', 'manual', 'tp_hit', 30, 3);
    await closed('GBP/USD', 'smc', 'cancelled', null, 4);
    await closed('USD/JPY', 'smc', 'tp_hit', 25, 45);
  });

  it('summarises by month, pair and source', async () => {
    const a = await as('analyst');
    const r = (await (await t.call('/admin/track-record', { cookie: a.cookie })).json()) as {
      total: Record<string, unknown>;
      bySource: Array<{ key: string; signals: number }>;
      byPair: Array<{ key: string; pips: number }>;
      byMonth: Array<{ key: string }>;
    };
    expect(r.total).toMatchObject({ signals: 5, tp: 3, sl: 1, cancelled: 1, winRate: 75, pips: 75, best: 40, worst: -20 });
    expect(Object.fromEntries(r.bySource.map(x => [x.key, x.signals]))).toEqual({ pipeline: 4, manual: 1 });
    expect(r.byPair.find(x => x.key === 'EUR/USD')!.pips).toBe(20);
    expect(r.byMonth.map(m => m.key)).toEqual(['2026-12', '2026-10']);
    const manual = (await (await t.call('/admin/track-record?source=manual', { cookie: a.cookie })).json()) as { total: { signals: number } };
    expect(manual.total.signals).toBe(1);
  });

  it('a not filled signal counts in neither the take profit rate nor the pips', async () => {
    await closed('AUD/USD', 'smc', 'not_filled', null, 1);
    const a = await as('analyst');
    const r = (await (await t.call('/admin/track-record', { cookie: a.cookie })).json()) as { total: Record<string, unknown> };
    expect(r.total).toMatchObject({ signals: 6, notFilled: 1, winRate: 75, pips: 75, avgPips: 18.8 });
  });

  it('exports CSV, audited; support cannot see it', async () => {
    const f = await as('finance');
    const res = await t.call('/admin/track-record.csv', { cookie: f.cookie });
    expect(res.headers.get('content-type')).toMatch(/text\/csv/);
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="auralis-track-record-2026-12-07\.csv"/);
    const lines = (await res.text()).trim().split('\n');
    expect(lines[0]).toMatch(/^sent_utc,pair,direction/);
    expect(lines).toHaveLength(6);
    expect(lines.some(l => l.includes(',manual,2,tp_hit,'))).toBe(true);
    expect(await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'admin.track_record_exported'))).toHaveLength(1);
    const s = await as('support');
    expect((await t.call('/admin/track-record', { cookie: s.cookie })).status).toBe(403);
  });
});

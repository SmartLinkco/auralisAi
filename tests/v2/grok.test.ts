import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { runSignalJob } from '../../src/signals/job.js';
import { runOutcomeTracker } from '../../src/signals/outcomes.js';
import type { Candle } from '../../src/signals/smc.js';
import { loginAdmin, makeAdmin } from './adminHelpers.js';
import { createTestApp, createTestDb, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
const H = 3600e3;
const TOKEN = 'connector-token-test';
const PRICES: Record<string, number> = { 'EUR/USD': 1.1, 'GBP/USD': 1.27, 'USD/JPY': 150, 'GBP/JPY': 190, 'AUD/USD': 0.66, 'USD/CAD': 1.36, 'EUR/JPY': 165, 'AUD/JPY': 99, 'XAU/USD': 3760 };

/** 600 hourly candles (newest first) gently waving around the price, ending an hour ago. */
const series = (pair: string, now: Date): Candle[] =>
  Array.from({ length: 600 }, (_, i) => {
    const p = PRICES[pair]! * (1 + 0.002 * Math.sin(i / 9));
    return { time: new Date(now.getTime() - (i + 1) * H), open: p, high: p * 1.0005, low: p * 0.9995, close: p };
  });

let fetched: string[][] = [];
beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});

beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  t = createTestApp(db);
  t.advance(2 * 24 * H); // Monday 12:00 UTC, market open
  fetched = [];
  t.deps.marketData = { hourly: async pairs => (fetched.push([...pairs]), Object.fromEntries(pairs.map(p => [p, series(p, t.deps.now())]))) };
  t.deps.grok = { connectorToken: TOKEN, webhookUrl: 'https://bot.grok.test/hooks/abc', webhookKey: 'hook-key' };
  t.deps.cronSecret = 'cron-secret';
});
afterEach(() => vi.unstubAllGlobals());

const rpc = (body: unknown, token: string | null = TOKEN) =>
  t.app.request('/api/v2/integrations/grok/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body)
  });
const call = async (name: string, args: unknown = {}) =>
  ((await (await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).json()) as {
    result: { content: Array<{ text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean };
  }).result;

const buy = { pair: 'EUR/USD', direction: 'BUY', entry: 1.1003, stopLoss: 1.0973, takeProfit: 1.1063, confidence: 74, reason: 'Hawkish ECB, pullback held' };

describe('connector (MCP)', () => {
  it('needs the connector token and is off until configured', async () => {
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, null)).status).toBe(401);
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, 'wrong')).status).toBe(401);
    t.deps.grok = {};
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(503);
  });

  it('speaks MCP: initialize, notifications, tools/list, unknown methods, no GET stream', async () => {
    const init = (await (await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'grok' } } })).json()) as {
      result: { protocolVersion: string; capabilities: unknown; serverInfo: { name: string } };
    };
    expect(init.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'auralis' } });
    expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    const list = (await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json()) as { result: { tools: Array<{ name: string }> } };
    expect(list.result.tools.map(x => x.name)).toEqual(['get_market_snapshot', 'submit_report']);
    expect(((await (await rpc({ jsonrpc: '2.0', id: 3, method: 'resources/list' })).json()) as { error: { code: number } }).error.code).toBe(-32601);
    expect((await t.app.request('/api/v2/integrations/grok/mcp', { headers: { Authorization: `Bearer ${TOKEN}` } })).status).toBe(405);
  });

  it('get_market_snapshot returns prices and the engine reading, then reuses it', async () => {
    const r = await call('get_market_snapshot');
    const snap = r.structuredContent as { pairs: Array<{ pair: string; price: number }>; rules: { minRiskReward: number } };
    expect(snap.pairs).toHaveLength(8);
    expect(snap.pairs[0]).toMatchObject({ pair: 'EUR/USD' });
    expect(snap.rules.minRiskReward).toBe(1);
    // the order rules travel with every snapshot, so the routine needs no settings change
    expect((snap.rules as unknown as { orders: Record<string, unknown> }).orders).toMatchObject({ marketValidHours: 1, pendingValidMarketHours: 24, cancelIfTargetOrStopFirst: true });
    await call('get_market_snapshot');
    expect(fetched).toHaveLength(1); // cached
  });
});

describe('submit_report', () => {
  beforeEach(async () => {
    await call('get_market_snapshot');
  });

  it('accepts a sound trade as shadow and rejects the rest with reasons', async () => {
    const r = await call('submit_report', {
      generatedAt: '2026-12-07T11:58:00Z',
      analysis: [{ pair: 'EUR/USD', bias: 'up', conviction: 70, reasons: ['ECB hawkish'], sources: [{ url: 'https://x.com/ecb/status/1' }] }],
      signals: [
        buy,
        { ...buy, pair: 'GBP/USD', entry: 1.3, stopLoss: 1.29, takeProfit: 1.32 }, // far from 1.27
        { ...buy, pair: 'USD/JPY', entry: 150, stopLoss: 150.5, takeProfit: 151 }, // stop on the wrong side
        { ...buy, entry: 1.1001 } // second EUR/USD in the same report
      ]
    });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toMatchObject({ accepted: [{ pair: 'EUR/USD' }] });
    const rej = (r.structuredContent as { rejected: Array<{ pair: string; reason: string }> }).rejected;
    expect(rej.map(x => x.pair)).toEqual(['GBP/USD', 'USD/JPY', 'EUR/USD']);
    expect(rej[0]!.reason).toMatch(/from the price/);
    expect(rej[2]!.reason).toMatch(/still open/);
    const rows = await db.select().from(schema.shadowSignals);
    expect(rows.filter(x => x.status === 'open')).toHaveLength(1);
    expect(rows.filter(x => x.status === 'rejected')).toHaveLength(3);
    const [rep] = await db.select().from(schema.grokReports);
    expect(rep).toMatchObject({ proposed: 4, accepted: 1 });
    // never a member signal
    expect(await db.select().from(schema.signals)).toHaveLength(0);
  });

  it('refuses a malformed report with a message the Bot can act on', async () => {
    const r = await call('submit_report', { signals: [{ ...buy, pair: 'BTC/USD' }] });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/signals\.0\.pair/);
    const bad = await call('submit_report', { analysis: [{ pair: 'EUR/USD', bias: 'up', conviction: 50, sources: [{ url: 'javascript:alert(1)' }] }] });
    expect(bad.isError).toBe(true);
  });

  it('rejects everything while the market is closed', async () => {
    t.advance(5 * 24 * H); // Saturday
    const r = await call('submit_report', { signals: [buy] });
    expect((r.structuredContent as { rejected: Array<{ reason: string }> }).rejected[0]!.reason).toMatch(/closed/);
  });

  it('the outcome tracker scores shadow trades in the same price request, apart from member signals', async () => {
    await call('submit_report', { signals: [buy] });
    const [s] = await db.select().from(schema.shadowSignals);
    // next hours: reaches the entry, then the take profit
    const at = s!.createdAt.getTime();
    const candles: Candle[] = [
      { time: new Date(at), open: 1.1, high: 1.1005, low: 1.0999, close: 1.1004 },
      { time: new Date(at + H), open: 1.1004, high: 1.107, low: 1.1, close: 1.106 }
    ];
    t.deps.marketData = { hourly: async pairs => (fetched.push([...pairs]), { 'EUR/USD': candles }) };
    t.advance(3 * H);
    fetched = [];
    const r = await runOutcomeTracker(t.deps);
    expect(r).toMatchObject({ outcome: 'done', checked: 0, shadow: { checked: 1, closed: 1 } });
    expect(fetched).toEqual([['EUR/USD']]);
    const [done] = await db.select().from(schema.shadowSignals).where(eq(schema.shadowSignals.id, s!.id));
    expect(done).toMatchObject({ status: 'closed', result: 'tp_hit', pips: '60.0' });
    expect(await db.select().from(schema.signalOutcomes)).toHaveLength(0);
  });
});

describe('gold (shadow only)', () => {
  const gold = () => t.app.request('/api/v2/cron/grok-gold', { method: 'POST', headers: { Authorization: 'Bearer cron-secret' } });
  const goldBuy = { pair: 'XAU/USD', direction: 'BUY', entry: 3761, stopLoss: 3741, takeProfit: 3801, reason: 'Real yields falling' };

  it('is fetched on its own, joins the next snapshot, and its trades are checked like the rest', async () => {
    expect(await (await gold()).json()).toMatchObject({ outcome: 'done' });
    expect(fetched).toEqual([['XAU/USD']]);
    const snap = (await call('get_market_snapshot')).structuredContent as { pairs: Array<{ pair: string }>; rules: { pairs: string[] } };
    expect(snap.pairs.map(p => p.pair)).toContain('XAU/USD');
    expect(snap.rules.pairs).toContain('XAU/USD');
    expect(fetched[1]).toHaveLength(8); // the forex request stays within 8 symbols
    const r = await call('submit_report', { signals: [goldBuy, { ...goldBuy, entry: 3900, stopLoss: 3880, takeProfit: 3940 }] });
    expect(r.structuredContent).toMatchObject({ accepted: [{ pair: 'XAU/USD' }], rejected: [{ pair: 'XAU/USD' }] });
    expect(await db.select().from(schema.signals)).toHaveLength(0);
  });

  it('is left out once its price is stale, so a gold trade is then refused', async () => {
    await gold();
    t.advance(2 * H);
    const snap = (await call('get_market_snapshot')).structuredContent as { pairs: Array<{ pair: string }> };
    expect(snap.pairs.map(p => p.pair)).not.toContain('XAU/USD');
    const r = await call('submit_report', { signals: [goldBuy] });
    expect((r.structuredContent as { rejected: Array<{ reason: string }> }).rejected[0]!.reason).toMatch(/No recent price/);
  });
});

describe('starting the routine', () => {
  const cron = () => t.app.request('/api/v2/cron/grok', { method: 'POST', headers: { Authorization: 'Bearer cron-secret' } });

  it('posts the snapshot to the webhook with its key, and records it', async () => {
    const sent: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => (sent.push({ url, init }), new Response('{}', { status: 200 })));
    const r = (await (await cron()).json()) as { outcome: string; pairs: number };
    expect(r).toMatchObject({ outcome: 'started', pairs: 8 });
    expect(sent[0]!.url).toBe('https://bot.grok.test/hooks/abc');
    expect((sent[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer hook-key');
    expect(JSON.parse(String(sent[0]!.init.body))).toMatchObject({ task: 'auralis_fx_research', snapshot: { pairs: expect.any(Array) } });
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'grok_trigger'));
    expect(log!.details).toMatchObject({ outcome: 'started' });
  });

  it('alerts when the Bot refuses, skips on the weekend and without setup, and needs the cron secret', async () => {
    vi.stubGlobal('fetch', async () => new Response('Automation run rate limit exceeded', { status: 429 }));
    expect(await (await cron()).json()).toMatchObject({ outcome: 'failed', stage: 'webhook', status: 429 });
    expect(t.alerts.at(-1)?.kind).toBe('grok_trigger_failed');
    t.advance(5 * 24 * H);
    expect(await (await cron()).json()).toMatchObject({ outcome: 'skipped', reason: 'forex market closed' });
    t.deps.grok = { connectorToken: TOKEN };
    expect(await (await cron()).json()).toMatchObject({ outcome: 'skipped', reason: 'webhook not configured' });
    expect((await t.app.request('/api/v2/cron/grok', { method: 'POST' })).status).toBe(401);
  });
});

describe('admin', () => {
  it('shows setup, reports and shadow trades; the track record keeps them apart', async () => {
    await call('get_market_snapshot');
    await call('submit_report', { analysis: [{ pair: 'EUR/USD', bias: 'up', conviction: 70 }], signals: [buy] });
    await makeAdmin(db, 'viewer@team.test', 'viewer');
    const v = await loginAdmin(t, 'viewer@team.test');
    const g = (await (await t.call('/admin/grok', { cookie: v.cookie })).json()) as { setup: Record<string, boolean>; reports: unknown[]; trades: Array<{ status: string }>; totals: { open: number } };
    expect(g.setup).toMatchObject({ webhook: true, connector: true, schedule: true });
    expect(g.reports).toHaveLength(1);
    expect(g.totals.open).toBe(1);
    const all = (await (await t.call('/admin/track-record', { cookie: v.cookie })).json()) as { open: number };
    expect(all.open).toBe(0); // member signals only
    const grok = (await (await t.call('/admin/track-record?source=grok', { cookie: v.cookie })).json()) as { open: number };
    expect(grok.open).toBe(1);
    await makeAdmin(db, 'support@team.test', 'support');
    const s = await loginAdmin(t, 'support@team.test');
    expect((await t.call('/admin/grok', { cookie: s.cookie })).status).toBe(403);
  });

  it('an analyst can start a run: gold first, then the Bot a minute later; viewers cannot', async () => {
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => (sent.push(url), new Response('{}', { status: 200 })));
    await makeAdmin(db, 'analyst@team.test', 'analyst');
    const a = await loginAdmin(t, 'analyst@team.test');
    const run = (goldDone = false) => t.call('/admin/grok/run', { cookie: a.cookie, body: { goldDone } });
    const first = (await (await run()).json()) as { step: string; waitSeconds: number };
    expect(first).toMatchObject({ step: 'gold', gold: 'done' });
    expect(fetched).toEqual([['XAU/USD']]);
    expect(sent).toHaveLength(0);
    t.advance(first.waitSeconds * 1000);
    const second = (await (await run(true)).json()) as { step: string; result: { outcome: string; pairs: number } };
    expect(second).toMatchObject({ step: 'start', result: { outcome: 'started', pairs: 9 } });
    expect(fetched[1]).toHaveLength(8);
    expect(sent).toEqual(['https://bot.grok.test/hooks/abc']);
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'admin.grok_run'));
    expect(logs).toHaveLength(2);
    // while the hourly jobs use the price feed
    t.advance(4 * 60_000); // :05
    expect(await (await run(true)).json()).toMatchObject({ error: 'grok_busy' });

    await makeAdmin(db, 'viewer2@team.test', 'viewer');
    const v = await loginAdmin(t, 'viewer2@team.test');
    expect((await t.call('/admin/grok/run', { cookie: v.cookie, body: {} })).status).toBe(403);
  });
});

describe('live generator switch', () => {
  const owner = async () => {
    await makeAdmin(db, 'owner@team.test', 'owner');
    return loginAdmin(t, 'owner@team.test');
  };
  const setGen = (cookie: string, generator: string, reason = 'Testing Grok live') =>
    t.call('/admin/strategy/generator', { cookie, method: 'PUT', body: { generator, reason } });

  it('only the Owner switches it, with a reason, once Grok is set up; audited', async () => {
    await makeAdmin(db, 'an@team.test', 'analyst');
    const a = await loginAdmin(t, 'an@team.test');
    expect((await setGen(a.cookie, 'grok')).status).toBe(403);
    const o = await owner();
    const view = (await (await t.call('/admin/strategy/generator', { cookie: o.cookie })).json()) as { generator: string; grokStats: { closedTrades: number; meetsBar: boolean } };
    expect(view).toMatchObject({ generator: 'engine', grokStats: { closedTrades: 0, meetsBar: false } });
    expect((await setGen(o.cookie, 'grok', 'x')).status).toBe(400);
    t.deps.grok = { connectorToken: TOKEN };
    expect(await (await setGen(o.cookie, 'grok')).json()).toMatchObject({ error: 'not_configured' });
    t.deps.grok = { connectorToken: TOKEN, webhookUrl: 'https://bot.grok.test/hooks/abc', webhookKey: 'hook-key' };
    expect((await setGen(o.cookie, 'grok')).status).toBe(200);
    expect((await setGen(o.cookie, 'grok')).status).toBe(400); // unchanged
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'admin.generator_changed'));
    expect(log!.details).toMatchObject({ from: 'engine', to: 'grok' });
  });

  it('while Grok is live: the hourly job stands down, and Grok\'s best qualifying trade reaches members', async () => {
    const o = await owner();
    await setGen(o.cookie, 'grok');
    t.deps.ai = {} as never;
    expect(await runSignalJob(t.deps)).toEqual({ outcome: 'grok_live' });

    const snap = (await call('get_market_snapshot')).structuredContent as { rules: { live: boolean; minConfidence: number } };
    expect(snap.rules).toMatchObject({ live: true, minConfidence: 85 });
    // below the confidence bar: shadow only
    const low = await call('submit_report', { signals: [{ ...buy, confidence: 70 }] });
    expect(low.structuredContent).toMatchObject({ live: { none: expect.stringMatching(/confidence 85/) } });
    expect(await db.select().from(schema.signals)).toHaveLength(0);

    const r = await call('submit_report', {
      signals: [
        { ...buy, pair: 'GBP/USD', entry: 1.2703, stopLoss: 1.2673, takeProfit: 1.2763, confidence: 88 },
        { ...buy, pair: 'USD/CAD', entry: 1.3603, stopLoss: 1.3573, takeProfit: 1.3663, confidence: 97 }
      ]
    });
    expect(r.structuredContent).toMatchObject({ live: { pair: 'USD/CAD', direction: 'BUY' } });
    expect(r.content[0]!.text).toMatch(/Sent live to members: BUY USD\/CAD/);
    const sent = await db.select().from(schema.signals);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ generator: 'grok_bot', status: 'live', pair: 'USD/CAD', confidence: 95 }); // capped to what members see
    // the gap between member signals still applies
    const again = await call('submit_report', { signals: [{ ...buy, pair: 'AUD/USD', entry: 0.6602, stopLoss: 0.6572, takeProfit: 0.6662, confidence: 92 }] });
    expect(again.structuredContent).toMatchObject({ live: { none: expect.stringMatching(/less than 4 hours/) } });
    expect(await db.select().from(schema.signals)).toHaveLength(1);
  });
});

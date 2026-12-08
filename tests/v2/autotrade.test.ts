import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { loginAdmin, makeAdmin } from './adminHelpers.js';
import { createTestApp, createTestDb, sessionCookie, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
const DAY = 864e5;
const MIN = 60_000;

beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});
beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  t = createTestApp(db);
});

async function login(email = 'ama@example.com', premium = true) {
  await t.call('/auth/signup', { body: { email, name: 'Ama', phone: '0241234567' } });
  const cookie = sessionCookie(await t.call('/auth/verify-code', { body: { email, code: t.lastCode() } }))!;
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  if (premium) {
    await db
      .update(schema.subscriptions)
      .set({ plan: 'premium', billing: 'monthly', expiresAt: new Date(t.deps.now().getTime() + 30 * DAY) })
      .where(eq(schema.subscriptions.userId, u!.id));
  }
  return { cookie, user: u! };
}

async function addSignal(over: Partial<typeof schema.signals.$inferInsert> = {}) {
  const [s] = await db
    .insert(schema.signals)
    .values({
      type: 'signal', pair: 'EUR/USD', direction: 'BUY', entry: '1.1', stopLoss: '1.09', takeProfit: '1.13',
      confidence: 80, insight: 'x', generator: 'test', status: 'live', createdAt: t.deps.now(), ...over
    })
    .returning();
  return s!;
}

const ea = (key: string, path: 'sync' | 'report', body: unknown = {}) =>
  t.app.request(`/api/v2/autotrade/ea/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body)
  });

type Sync = { ok: boolean; trading: boolean; reason: string | null; signals: Array<{ id: string; symbol: string; expiresAt: string }>; close: string[]; settings: { riskPct: number } };
const sync = async (key: string, body: unknown = {}) => (await (await ea(key, 'sync', body)).json()) as Sync;

/** A premium member with one connected account, switched on. */
async function connected() {
  const m = await login();
  const r = (await (await t.call('/autotrade/accounts', { cookie: m.cookie, body: { label: 'Exness demo' } })).json()) as { key: string; account: { id: string } };
  const on = await t.call(`/autotrade/accounts/${r.account.id}`, { method: 'PATCH', cookie: m.cookie, body: { enabled: true, consent: true } });
  expect(on.status).toBe(200);
  return { ...m, key: r.key, id: r.account.id };
}

describe('connecting an account', () => {
  it('is Premium only, shows the key once and allows three accounts', async () => {
    const free = await login('kofi@example.com', false);
    expect((await t.call('/autotrade/accounts', { cookie: free.cookie, body: { label: 'Mine' } })).status).toBe(403);

    const { cookie } = await login();
    const r = (await (await t.call('/autotrade/accounts', { cookie, body: { label: 'Exness demo' } })).json()) as { key: string; account: { keyPrefix: string; enabled: boolean } };
    expect(r.key).toMatch(/^aur_[A-Za-z0-9_-]{43}$/);
    expect(r.key.startsWith(r.account.keyPrefix)).toBe(true);
    expect(r.account.enabled).toBe(false);
    const [row] = await db.select().from(schema.tradingAccounts);
    expect(row!.keyHash).not.toContain(r.key); // only a hash is stored

    const list = (await (await t.call('/autotrade', { cookie })).json()) as { accounts: Array<Record<string, unknown>> };
    expect(list.accounts).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(r.key);

    await t.call('/autotrade/accounts', { cookie, body: { label: 'Two' } });
    await t.call('/autotrade/accounts', { cookie, body: { label: 'Three' } });
    expect((await t.call('/autotrade/accounts', { cookie, body: { label: 'Four' } })).status).toBe(409);
  });

  it('needs the risk notice accepted before switching on, and validates settings', async () => {
    const { cookie } = await login();
    const r = (await (await t.call('/autotrade/accounts', { cookie, body: { label: 'A' } })).json()) as { account: { id: string } };
    const path = `/autotrade/accounts/${r.account.id}`;
    expect((await (await t.call(path, { method: 'PATCH', cookie, body: { enabled: true } })).json()) as object).toMatchObject({ error: 'consent_required' });
    const bad = await t.call(path, { method: 'PATCH', cookie, body: { settings: { pairs: ['EUR/USD'], riskPct: 5 } } });
    expect(bad.status).toBe(400);
    const ok = (await (await t.call(path, { method: 'PATCH', cookie, body: { enabled: true, consent: true } })).json()) as { account: { enabled: boolean; consented: boolean } };
    expect(ok.account).toMatchObject({ enabled: true, consented: true });
  });

  it("can't touch another member's account", async () => {
    const a = await connected();
    const other = await login('yaw@example.com');
    expect((await t.call(`/autotrade/accounts/${a.id}`, { method: 'PATCH', cookie: other.cookie, body: { enabled: false } })).status).toBe(404);
    expect((await t.call(`/autotrade/accounts/${a.id}`, { method: 'DELETE', cookie: other.cookie })).status).toBe(404);
  });
});

describe('the EA', () => {
  it('needs a valid key, and records what the terminal reports', async () => {
    expect((await ea('aur_' + 'x'.repeat(43), 'sync')).status).toBe(401);
    expect((await ea('nonsense', 'sync')).status).toBe(401);
    const a = await connected();
    const r = await sync(a.key, { version: '1.00', account: { login: 5012345, server: 'Exness-MT5Trial9', broker: 'Exness', type: 'demo', currency: 'USD', balance: 1000, equity: 998.5 } });
    expect(r).toMatchObject({ ok: true, trading: true, reason: null, signals: [], close: [] });
    const [row] = await db.select().from(schema.tradingAccounts);
    expect(row).toMatchObject({ login: '5012345', accountType: 'demo', balance: '1000.00', eaVersion: '1.00' });
    expect(row!.lastSeenAt).toBeTruthy();
  });

  it('gets each new signal once, never older ones or ones from before it was switched on', async () => {
    await addSignal({ pair: 'GBP/USD' }); // published before the account was switched on
    t.advance(MIN);
    const a = await connected();
    t.advance(MIN);
    const s = await addSignal();
    const first = await sync(a.key);
    expect(first.signals.map(x => x.id)).toEqual([s.id]);
    expect(first.signals[0]!.symbol).toBe('EURUSD');
    expect((await sync(a.key)).signals).toEqual([]); // claimed
    t.advance(40 * MIN);
    await addSignal({ createdAt: new Date(t.deps.now().getTime() - 31 * MIN) }); // too old
    expect((await sync(a.key)).signals).toEqual([]);
  });

  it("skips signals outside the member's pairs or below their confidence, with the reason", async () => {
    const a = await connected();
    const { defaults } = (await (await t.call('/autotrade', { cookie: a.cookie })).json()) as { defaults: Record<string, unknown> };
    await t.call(`/autotrade/accounts/${a.id}`, { method: 'PATCH', cookie: a.cookie, body: { settings: { ...defaults, pairs: ['EUR/USD'], minConfidence: 70 } } });
    t.advance(MIN);
    await addSignal({ pair: 'USD/JPY', entry: '150', stopLoss: '149', takeProfit: '152' });
    await addSignal({ confidence: 60 });
    const ok = await addSignal({ confidence: 75 });
    expect((await sync(a.key)).signals.map(x => x.id)).toEqual([ok.id]);
    const rows = await db.select().from(schema.tradeExecutions);
    expect(rows.filter(r => r.status === 'skipped').map(r => r.reason).sort()).toEqual([
      'Confidence 60 is below your minimum of 70',
      'USD/JPY is not in your pairs'
    ]);
  });

  it('gets nothing while switched off, not Premium, or paused by the admin', async () => {
    const a = await connected();
    await t.call(`/autotrade/accounts/${a.id}`, { method: 'PATCH', cookie: a.cookie, body: { enabled: false } });
    await addSignal();
    t.advance(MIN);
    expect(await sync(a.key)).toMatchObject({ trading: false, reason: 'switched_off', signals: [] });

    await t.call(`/autotrade/accounts/${a.id}`, { method: 'PATCH', cookie: a.cookie, body: { enabled: true } });
    await db.update(schema.subscriptions).set({ expiresAt: new Date(t.deps.now().getTime() - 1000) });
    expect(await sync(a.key)).toMatchObject({ trading: false, reason: 'premium_required' });
    await db.update(schema.subscriptions).set({ expiresAt: new Date(t.deps.now().getTime() + DAY) });

    await makeAdmin(db, 'owner@auralis.test', 'owner');
    const o = await loginAdmin(t, 'owner@auralis.test');
    expect((await t.call('/admin/autotrade/pause', { cookie: o.cookie, body: { reason: 'Broker outage' } })).status).toBe(200);
    await addSignal(); // published while paused: never traded
    expect(await sync(a.key)).toMatchObject({ trading: false, reason: 'paused_by_auralis' });
    t.advance(6 * MIN); // the login's authenticator code is no longer fresh
    expect((await t.call('/admin/autotrade/resume', { cookie: o.cookie, body: { reason: 'All clear now' } })).status).toBe(403);
    await o.stepUp();
    expect((await t.call('/admin/autotrade/resume', { cookie: o.cookie, body: { reason: 'All clear now' } })).status).toBe(200);
    const s = await addSignal();
    expect((await sync(a.key)).signals.map(x => x.id)).toEqual([s.id]);
  });

  it('a disconnected or rotated key stops working', async () => {
    const a = await connected();
    const rot = (await (await t.call(`/autotrade/accounts/${a.id}/key`, { cookie: a.cookie, body: {} })).json()) as { key: string };
    expect((await ea(a.key, 'sync')).status).toBe(401);
    expect((await ea(rot.key, 'sync')).status).toBe(200);
    await t.call(`/autotrade/accounts/${a.id}`, { method: 'DELETE', cookie: a.cookie });
    expect((await ea(rot.key, 'sync')).status).toBe(401);
  });

  it('reports move forward only, and ended signals are sent back to close', async () => {
    const a = await connected();
    t.advance(MIN);
    const s1 = await addSignal();
    const s2 = await addSignal({ pair: 'GBP/USD', entry: '1.27', stopLoss: '1.26', takeProfit: '1.3' });
    await sync(a.key);
    expect((await ea(a.key, 'report', { signalId: s1.id, status: 'filled', ticket: 123, lots: 0.05, price: 1.1001 })).status).toBe(200);
    expect((await ea(a.key, 'report', { signalId: s2.id, status: 'placed', ticket: 124, lots: 0.04 })).status).toBe(200);
    expect(await (await ea(a.key, 'report', { signalId: s1.id, status: 'placed' })).json()).toMatchObject({ ignored: true });

    // s1 cancelled by Auralis → close the trade; s2 hit its take profit before the pending order filled → delete it
    await db.insert(schema.signalOutcomes).values({ signalId: s1.id, result: 'cancelled', closedAt: t.deps.now() });
    await db.insert(schema.signalOutcomes).values({ signalId: s2.id, result: 'tp_hit', closedAt: t.deps.now() });
    expect((await sync(a.key)).close.sort()).toEqual([s1.id, s2.id].sort());

    await ea(a.key, 'report', { signalId: s1.id, status: 'closed', profit: -3.2 });
    await ea(a.key, 'report', { signalId: s2.id, status: 'cancelled', reason: 'Signal ended' });
    expect((await sync(a.key)).close).toEqual([]);
    const [e] = await db.select().from(schema.tradeExecutions).where(eq(schema.tradeExecutions.signalId, s1.id));
    expect(e).toMatchObject({ status: 'closed', ticket: '123', lots: '0.05', profit: '-3.20' });

    const mine = (await (await t.call('/autotrade', { cookie: a.cookie })).json()) as { executions: Array<{ status: string; pair: string }> };
    expect(mine.executions.map(x => x.status).sort()).toEqual(['cancelled', 'closed']);
  });
});

describe('admin', () => {
  it('lists accounts and executions, and can switch one off', async () => {
    const a = await connected();
    await sync(a.key, { account: { type: 'real', balance: 500, currency: 'USD' } });
    await makeAdmin(db, 'help@auralis.test', 'support');
    const sup = await loginAdmin(t, 'help@auralis.test');
    const r = (await (await t.call('/admin/autotrade', { cookie: sup.cookie })).json()) as { totals: Record<string, number>; accounts: Array<{ email: string }> };
    expect(r.totals).toMatchObject({ connected: 1, on: 1, online: 1, real: 1 });
    expect(r.accounts[0]!.email).toBe('ama@example.com');
    expect((await t.call('/admin/autotrade/pause', { cookie: sup.cookie, body: { reason: 'not mine to do' } })).status).toBe(403);
    expect((await t.call(`/admin/autotrade/accounts/${a.id}/off`, { cookie: sup.cookie, body: { reason: 'Member asked by phone' } })).status).toBe(200);
    expect(await sync(a.key)).toMatchObject({ reason: 'switched_off' });
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'admin.autotrade_account_off'));
    expect(audit).toHaveLength(1);
  });
});

describe('plain-text sync for the MQL5 EA', () => {
  it('lists settings, signals, closes and working trades one per line', async () => {
    const a = await connected();
    t.advance(MIN);
    const s1 = await addSignal();
    const res = await t.app.request('/api/v2/autotrade/ea/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/plain', Authorization: `Bearer ${a.key}` },
      body: '{}'
    });
    expect(res.headers.get('content-type')).toContain('text/plain');
    const text = await res.text();
    expect(text).toContain('trading=1\n');
    expect(text).toContain('riskPct=0.5\n');
    const expires = Math.floor(s1.createdAt.getTime() / 1000) + 24 * 3600;
    expect(text).toContain(`sig=${s1.id}|EURUSD|BUY|1.1|1.09|1.13|${expires}\n`);
    await ea(a.key, 'report', { signalId: s1.id, status: 'filled', ticket: 9 });
    const again = await (await t.app.request('/api/v2/autotrade/ea/sync', {
      method: 'POST',
      headers: { Accept: 'text/plain', Authorization: `Bearer ${a.key}` },
      body: '{}'
    })).text();
    expect(again).toContain(`work=${s1.id}|filled|`);
    expect(again).not.toContain('sig=');
  });
});

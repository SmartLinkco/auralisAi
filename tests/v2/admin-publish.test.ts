import type { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { loginAdmin, makeAdmin } from './adminHelpers.js';
import { createTestApp, createTestDb, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
let texts: Array<{ to: string[]; body: string }>;
const DAY = 864e5;

beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});

beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  t = createTestApp(db);
  t.advance(2 * DAY); // Monday 2026-12-07 12:00 UTC: market open
  t.deps.marketData = {
    hourly: async pairs => Object.fromEntries(pairs.map(p => [p, [{ time: t.deps.now(), open: 1.1, high: 1.1, low: 1.1, close: p.includes('JPY') ? 150 : 1.1 }]]))
  };
  texts = [];
  t.deps.sms = { send: async (to, body) => { texts.push({ to, body }); return {}; } };
});

const SIGNAL = {
  type: 'signal',
  pair: 'EUR/USD',
  direction: 'BUY',
  entry: 1.1002,
  stopLoss: 1.098,
  takeProfit: 1.105,
  confidence: 80,
  insight: 'Bullish order block retest after a break of structure on H1.'
};
const TIP = { type: 'tip', title: 'Size every trade', intro: 'Risk the same small share of your account on each trade.', points: ['1% per trade', 'Set the stop first'] };

async function members() {
  const [p] = await db.insert(schema.users).values({ email: 'prem@example.com', name: 'P', phone: '+233241234567' }).returning();
  await db.insert(schema.subscriptions).values({ userId: p!.id, plan: 'premium', billing: 'monthly', status: 'active', expiresAt: new Date(t.deps.now().getTime() + 10 * DAY) });
  const [f] = await db.insert(schema.users).values({ email: 'free@example.com', name: 'F' }).returning();
  await db.insert(schema.subscriptions).values({ userId: f!.id, plan: 'free' });
}

async function analyst() {
  await makeAdmin(db, 'an@team.test', 'analyst');
  return loginAdmin(t, 'an@team.test');
}

describe('preview', () => {
  it('shows the email, SMS and audience without sending anything', async () => {
    await members();
    const a = await analyst();
    const before = t.outbox.length;
    const res = await t.call('/admin/publish/preview', { cookie: a.cookie, body: SIGNAL });
    expect(res.status).toBe(200);
    const r = (await res.json()) as { email: { subject: string; html: string }; sms: string; audience: Record<string, number>; check: { riskReward: string } };
    expect(r.email.subject).toMatch(/EUR\/USD/);
    expect(r.sms).toMatch(/^BUY EUR\/USD\nEntry 1.10020 \(market\)\nSL 1.09800\nTP 1.10500\nConfidence 80%\nValid till 13:00 UTC on Mon 7 Dec\n/);
    expect(r.sms.length).toBeLessThanOrEqual(160);
    // the analyst has a Free member account too
    expect(r.audience).toMatchObject({ emailPremium: 1, emailFree: 2, sms: 1 });
    expect(r.check.riskReward).toBe('1:2.2');
    expect(t.outbox.length).toBe(before);
    expect(await db.select().from(schema.signals)).toHaveLength(0);
  });

  it('applies the pipeline rules', async () => {
    const a = await analyst();
    const why = async (body: object) => ((await (await t.call('/admin/publish/preview', { cookie: a.cookie, body })).json()) as { message: string }).message;
    expect(await why({ ...SIGNAL, stopLoss: 1.101 })).toMatch(/SL < entry < TP/);
    expect(await why({ ...SIGNAL, takeProfit: 1.101 })).toMatch(/below 1:1/);
    expect(await why({ ...SIGNAL, entry: 1.11, stopLoss: 1.105, takeProfit: 1.12 })).toMatch(/from the live price/);
    expect(await why({ ...SIGNAL, pair: 'XAU/USD' })).toBeTruthy();
    expect(await why({ ...SIGNAL, insight: 'short' })).toMatch(/20 characters/);
  });

  it('refuses signals while the market is closed, but tips are fine', async () => {
    t.advance(5 * DAY); // Saturday
    const a = await analyst();
    expect(((await (await t.call('/admin/publish/preview', { cookie: a.cookie, body: SIGNAL })).json()) as { error: string }).error).toBe('market_closed');
    expect((await t.call('/admin/publish/preview', { cookie: a.cookie, body: TIP })).status).toBe(200);
  });

  it('is for analysts and the owner only', async () => {
    for (const role of ['support', 'finance', 'viewer'] as const) {
      await makeAdmin(db, `${role}@team.test`, role);
      const x = await loginAdmin(t, `${role}@team.test`);
      expect((await t.call('/admin/publish/preview', { cookie: x.cookie, body: SIGNAL })).status).toBe(403);
    }
  });
});

describe('send', () => {
  it('sends a manual signal by email and SMS, labelled manual and audited', async () => {
    await members();
    const a = await analyst();
    const sentBefore = t.outbox.length;
    const res = await t.call('/admin/publish', { cookie: a.cookie, body: { ...SIGNAL, key: randomUUID() } });
    expect(res.status).toBe(200);
    const [s] = await db.select().from(schema.signals);
    expect(s).toMatchObject({ generator: 'manual', status: 'live', pair: 'EUR/USD', direction: 'BUY', confidence: 80 });
    expect(t.outbox.slice(sentBefore).map(m => m.to).sort()).toEqual(['an@team.test', 'free@example.com', 'prem@example.com']);
    expect(texts).toHaveLength(1);
    expect(texts[0]!.to).toEqual(['+233241234567']);
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'admin.manual_signal'));
    expect(log!.details).toMatchObject({ signalId: s!.id, emails: 3, sms: 1 });
  });

  it('the same key sends once', async () => {
    await members();
    const a = await analyst();
    const key = randomUUID();
    expect((await t.call('/admin/publish', { cookie: a.cookie, body: { ...TIP, key } })).status).toBe(200);
    expect((await t.call('/admin/publish', { cookie: a.cookie, body: { ...TIP, key } })).status).toBe(409);
    expect(await db.select().from(schema.signals)).toHaveLength(1);
  });

  it('a rejected attempt does not use up the key', async () => {
    const a = await analyst();
    const key = randomUUID();
    expect((await t.call('/admin/publish', { cookie: a.cookie, body: { ...SIGNAL, stopLoss: 1.2, key } })).status).toBe(400);
    expect((await t.call('/admin/publish', { cookie: a.cookie, body: { ...SIGNAL, key } })).status).toBe(200);
  });

  it('needs a fresh authenticator code', async () => {
    const a = await analyst();
    t.advance(6 * 60_000);
    const r = await t.call('/admin/publish', { cookie: a.cookie, body: { ...TIP, key: randomUUID() } });
    expect(((await r.json()) as { error: string }).error).toBe('step_up_required');
    await a.stepUp();
    expect((await t.call('/admin/publish', { cookie: a.cookie, body: { ...TIP, key: randomUUID() } })).status).toBe(200);
  });

  it('a manual tip goes by email only, as an educational post', async () => {
    await members();
    const a = await analyst();
    const sentBefore = t.outbox.length;
    expect((await t.call('/admin/publish', { cookie: a.cookie, body: { ...TIP, key: randomUUID() } })).status).toBe(200);
    const [s] = await db.select().from(schema.signals);
    expect(s).toMatchObject({ type: 'tip', generator: 'manual_tip', status: 'educational', title: 'Size every trade' });
    expect(s!.insight).toContain('• 1% per trade');
    expect(t.outbox.length - sentBefore).toBe(3);
    expect(texts).toHaveLength(0);
  });

  it('manual signals are tracked by the outcome tracker like any other', async () => {
    const a = await analyst();
    await t.call('/admin/publish', { cookie: a.cookie, body: { ...SIGNAL, key: randomUUID() } });
    const list = (await (await t.call('/admin/signals', { cookie: a.cookie })).json()) as { signals: Array<{ generator: string; status: string; result: null }> };
    expect(list.signals[0]).toMatchObject({ generator: 'manual', status: 'live', result: null });
  });
});

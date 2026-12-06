import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { createTestApp, createTestDb, sessionCookie, TABLES } from './helpers.js';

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
});

async function login(email = 'ama@example.com', premium = false) {
  await t.call('/auth/signup', { body: { email, name: 'Ama', phone: '0241234567' } });
  const cookie = sessionCookie(await t.call('/auth/verify-code', { body: { email, code: t.lastCode() } }))!;
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  if (premium) {
    await db
      .update(schema.subscriptions)
      .set({ plan: 'premium', billing: 'monthly', expiresAt: new Date(t.deps.now().getTime() + 30 * DAY), paystackSubscriptionCode: 'SUB_1', paystackEmailToken: 'tok' })
      .where(eq(schema.subscriptions.userId, u!.id));
  }
  return { cookie, user: u! };
}

async function addSignal(at: string, over: Partial<typeof schema.signals.$inferInsert> = {}) {
  const [s] = await db
    .insert(schema.signals)
    .values({
      type: 'signal', pair: 'EUR/USD', direction: 'BUY', entry: '1.1', stopLoss: '1.09', takeProfit: '1.13',
      confidence: 90, insight: 'x', generator: 'test', status: 'live', createdAt: new Date(at),
      analysis: { riskReward: 3 }, ...over
    })
    .returning();
  return s!;
}

describe('GET /signals', () => {
  beforeEach(async () => {
    await addSignal('2026-12-01T08:00:00Z', { pair: 'DAY1-A' });
    await addSignal('2026-12-01T14:00:00Z', { pair: 'DAY1-B' });
    await addSignal('2026-12-02T09:00:00Z', { pair: 'DAY2-A' });
    await addSignal('2026-12-02T10:00:00Z', { type: 'tip', pair: null, direction: null, entry: null, stopLoss: null, takeProfit: null, confidence: null, title: 'Tip' });
    await addSignal('2026-12-02T11:00:00Z', { pair: 'REJECTED', status: 'rejected' });
  });

  it('shows Free users tips and only the first trade signal of each day', async () => {
    const { cookie } = await login();
    const r = (await (await t.call('/signals', { cookie })).json()) as { plan: string; signals: Array<{ type: string; pair: string | null }> };
    expect(r.plan).toBe('free');
    expect(r.signals.map(s => s.pair ?? s.type)).toEqual(['tip', 'DAY2-A', 'DAY1-A']);
  });

  it('shows Premium users everything except rejected signals, with numbers and outcome', async () => {
    const { cookie } = await login('p@example.com', true);
    const day1b = (await db.select().from(schema.signals).where(eq(schema.signals.pair, 'DAY1-B')))[0]!;
    await db.insert(schema.signalOutcomes).values({ signalId: day1b.id, result: 'tp_hit', pips: '30', closedAt: new Date() });
    const r = (await (await t.call('/signals?limit=10', { cookie })).json()) as { signals: Array<Record<string, unknown>> };
    expect(r.signals.map(s => s.pair ?? s.type)).toEqual(['tip', 'DAY2-A', 'DAY1-B', 'DAY1-A']);
    expect(r.signals[2]).toMatchObject({ entry: 1.1, riskReward: 3, status: 'closed', result: 'tp_hit', pips: 30 });
  });

  it('needs a login', async () => {
    expect((await t.call('/signals')).status).toBe(401);
  });
});

describe('POST /me/delete', () => {
  it('stops the Paystack renewal, removes personal data, logs out, and frees the email', async () => {
    const { cookie, user } = await login('p@example.com', true);
    expect(await (await t.call('/me/delete', { method: 'POST', cookie })).json()).toEqual({ ok: true });
    expect(t.disabled).toEqual([{ code: 'SUB_1', token: 'tok' }]);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, user.id));
    expect(u).toMatchObject({ status: 'deleted', name: '', phone: null, signalEmails: false, signalSms: false, email: `deleted+${user.id}@deleted.invalid` });
    expect((await t.call('/me', { cookie })).status).toBe(401);
    t.advance(61_000);
    expect((await t.call('/auth/signup', { body: { email: 'p@example.com', name: 'Again' } })).status).toBe(200);
    expect(await db.select().from(schema.users)).toHaveLength(2);
  });

  it('keeps the account if Paystack cannot stop the renewal', async () => {
    const { cookie, user } = await login('p@example.com', true);
    t.deps.paystack.disableSubscription = async () => { throw new Error('paystack down'); };
    const res = await t.call('/me/delete', { method: 'POST', cookie });
    expect(res.status).toBe(502);
    expect((await db.select().from(schema.users).where(eq(schema.users.id, user.id)))[0]!.status).toBe('active');
  });
});

describe('POST /enterprise/inquiry', () => {
  const form = { name: 'Kojo', email: 'kojo@firm.com', company: 'Firm Ltd', message: 'We want 50 seats' };

  it('emails the enquiry with reply-to, once per sender per 10 minutes', async () => {
    t.deps.enquiryTo = 'sales@example.com';
    expect(await (await t.call('/enterprise/inquiry', { body: form })).json()).toEqual({ ok: true });
    expect(t.outbox.at(-1)).toMatchObject({ to: 'sales@example.com', replyTo: 'kojo@firm.com', subject: 'Auralis AI enterprise enquiry: Firm Ltd' });
    expect(t.outbox.at(-1)!.text).toContain('We want 50 seats');
    const before = t.outbox.length;
    expect(await (await t.call('/enterprise/inquiry', { body: form })).json()).toMatchObject({ ok: true, duplicate: true });
    expect(t.outbox).toHaveLength(before);
  });

  it('rejects incomplete forms', async () => {
    t.deps.enquiryTo = 'sales@example.com';
    expect((await t.call('/enterprise/inquiry', { body: { ...form, company: '' } })).status).toBe(400);
  });
});

import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { createTestApp, createTestDb, sessionCookie, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
let userId: string;
const DAY = 864e5;

beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});

beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  const [u] = await db.insert(schema.users).values({ email: 'kwame@example.com', name: 'Kwame' }).returning();
  userId = u!.id;
  t = createTestApp(db);
});

async function login() {
  await t.call('/auth/request-code', { body: { email: 'kwame@example.com' } });
  const res = await t.call('/auth/verify-code', { body: { email: 'kwame@example.com', code: t.lastCode() } });
  return sessionCookie(res)!;
}

const charge = (over: Partial<{ reference: string; amount: number; currency: string; billing: string; userId: string; status: string }> = {}) => ({
  event: 'charge.success',
  data: {
    id: 1,
    reference: over.reference ?? 'AUR_ref_1',
    status: over.status ?? 'success',
    amount: over.amount ?? 29_900,
    currency: over.currency ?? 'GHS',
    paid_at: '2026-12-05T12:00:00Z',
    customer: { email: 'kwame@example.com' },
    metadata: { userId: over.userId ?? userId, billing: over.billing ?? 'monthly' }
  }
});

const plan = async (cookie: string) => ((await (await t.call('/me', { cookie })).json()) as { plan: string; subscription: { expiresAt: string } | null });
const currentSub = async () =>
  (await db.select().from(schema.subscriptions)).find(s => s.status === 'active' || s.status === 'cancelled');

describe('checkout', () => {
  it('card renews through the Paystack plan; mobile money is one payment with no plan', async () => {
    const cookie = await login();
    const card = await (await t.call('/billing/checkout', { body: { billing: 'monthly', method: 'card' }, cookie })).json();
    expect(card).toMatchObject({ ok: true, recurring: true });
    expect(t.checkouts.at(-1)).toMatchObject({ planCode: 'PLN_monthly_test', channels: ['card'], amountMinor: 29_900 });

    const momo = await (await t.call('/billing/checkout', { body: { billing: 'annual', method: 'mobile_money' }, cookie })).json();
    expect(momo).toMatchObject({ ok: true, recurring: false });
    expect(t.checkouts.at(-1)).toMatchObject({ channels: ['mobile_money'], amountMinor: 287_040, metadata: { billing: 'annual', method: 'mobile_money' } });
    expect(t.checkouts.at(-1)!.planCode).toBeUndefined();

    // no method given: card, as before
    await t.call('/billing/checkout', { body: { billing: 'monthly' }, cookie });
    expect(t.checkouts.at(-1)).toMatchObject({ planCode: 'PLN_monthly_test', channels: ['card'] });
    expect((await t.call('/billing/checkout', { body: { billing: 'monthly', method: 'bitcoin' }, cookie })).status).toBe(400);
  });

  it('a stale card plan price does not block mobile money', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const cookie = await login();
    t.planAmounts.PLN_monthly_test = { amountMinor: 12_000, currency: 'GHS' };
    expect((await t.call('/billing/checkout', { body: { billing: 'monthly', method: 'mobile_money' }, cookie })).status).toBe(200);
    vi.restoreAllMocks();
  });

  it('a mobile money payment gives Premium that /me shows as not renewing', async () => {
    const cookie = await login();
    await t.webhook(charge({ billing: 'monthly', reference: 'AUR_momo_1' }));
    const me = (await (await t.call('/me', { cookie })).json()) as { plan: string; subscription: { renews: boolean } };
    expect(me).toMatchObject({ plan: 'premium', subscription: { renews: false } });
  });

  it('blocks checkout and alerts if the Paystack plan still charges an old price', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const cookie = await login();
    t.planAmounts.PLN_monthly_test = { amountMinor: 12_000, currency: 'GHS' };
    const res = await t.call('/billing/checkout', { body: { billing: 'monthly' }, cookie });
    expect(res.status).toBe(503);
    expect(t.checkouts).toHaveLength(0);
    expect(t.alerts[0]).toMatchObject({ kind: 'paystack_plan_mismatch', summary: expect.stringMatching(/GHS 120, site price is GHS 299/) });
    t.planAmounts.PLN_monthly_test = { amountMinor: 29_900, currency: 'GHS' };
    expect((await t.call('/billing/checkout', { body: { billing: 'monthly' }, cookie })).status).toBe(200);
    vi.restoreAllMocks();
  });

  it('requires login', async () => {
    expect((await t.call('/billing/checkout', { body: { billing: 'monthly' } })).status).toBe(401);
  });

  it('charges the server price, not anything the browser sends', async () => {
    const cookie = await login();
    const res = await t.call('/billing/checkout', { body: { billing: 'annual', amount: 1 }, cookie });
    const body = (await res.json()) as { authorizationUrl: string; reference: string };
    expect(res.status).toBe(200);
    expect(body.authorizationUrl).toContain(body.reference);
    expect(t.checkouts[0]).toMatchObject({
      email: 'kwame@example.com',
      amountMinor: 287_040,
      currency: 'GHS',
      metadata: { userId, billing: 'annual' },
      planCode: 'PLN_annual_test',
      callbackUrl: 'https://auralis.test/dashboard.html?payment=processing'
    });
  });

  it('rejects unknown plans', async () => {
    const cookie = await login();
    expect((await t.call('/billing/checkout', { body: { billing: 'lifetime' }, cookie })).status).toBe(400);
  });
});

describe('paystack webhook', () => {
  it('rejects unsigned and wrongly signed events without storing them', async () => {
    expect((await t.webhook(charge(), '')).status).toBe(401);
    expect((await t.webhook(charge(), 'ab'.repeat(64))).status).toBe(401);
    expect(await db.select().from(schema.webhookEvents)).toHaveLength(0);
    expect(await currentSub()).toBeUndefined();
  });

  it('grants 30 days of Premium for a monthly payment', async () => {
    const cookie = await login();
    const res = await t.webhook(charge());
    expect(await res.json()).toMatchObject({ ok: true, applied: true });
    const me = await plan(cookie);
    expect(me.plan).toBe('premium');
    expect(new Date(me.subscription!.expiresAt).getTime() - t.deps.now().getTime()).toBe(30 * DAY);
    const [payment] = await db.select().from(schema.payments);
    expect(payment).toMatchObject({ reference: 'AUR_ref_1', amountMinor: 29_900, currency: 'GHS', userId });
  });

  it('grants 365 days for an annual payment', async () => {
    await t.webhook(charge({ billing: 'annual', amount: 287_040 }));
    const sub = await currentSub();
    expect(sub!.expiresAt!.getTime() - t.deps.now().getTime()).toBe(365 * DAY);
  });

  it('processes a redelivered event only once', async () => {
    await t.webhook(charge());
    const again = await t.webhook(charge());
    expect(await again.json()).toMatchObject({ ok: true, duplicate: true });
    const sub = await currentSub();
    expect(sub!.expiresAt!.getTime() - t.deps.now().getTime()).toBe(30 * DAY);
    expect(await db.select().from(schema.payments)).toHaveLength(1);
  });

  it('never extends twice for the same payment reference, even under a different event', async () => {
    await t.webhook(charge());
    // Get past the event-level dedupe, so only the payment-reference gate is left to stop it.
    await client.exec(`delete from webhook_events`);
    await t.webhook({ ...charge(), data: { ...charge().data, id: 2 } });
    const sub = await currentSub();
    expect(sub!.expiresAt!.getTime() - t.deps.now().getTime()).toBe(30 * DAY);
  });

  it('adds a renewal on top of the time still remaining', async () => {
    await t.webhook(charge({ reference: 'R1' }));
    t.advance(10 * DAY);
    await t.webhook(charge({ reference: 'R2' }));
    const sub = await currentSub();
    // 20 days left + 30 new
    expect(sub!.expiresAt!.getTime() - t.deps.now().getTime()).toBe(50 * DAY);
    expect((await db.select().from(schema.subscriptions)).filter(s => s.status !== 'expired')).toHaveLength(1);
  });

  it('starts a fresh period after Premium has lapsed, keeping the old one as history', async () => {
    await t.webhook(charge({ reference: 'R1' }));
    t.advance(40 * DAY);
    await t.webhook(charge({ reference: 'R2' }));
    const subs = await db.select().from(schema.subscriptions);
    expect(subs.map(s => s.status).sort()).toEqual(['active', 'expired']);
    expect((await currentSub())!.expiresAt!.getTime() - t.deps.now().getTime()).toBe(30 * DAY);
  });

  it('upgrades a free subscription', async () => {
    await db.insert(schema.subscriptions).values({ userId, plan: 'free' });
    await t.webhook(charge());
    expect((await currentSub())!.plan).toBe('premium');
  });

  it('records but does not reward an underpayment', async () => {
    const res = await t.webhook(charge({ billing: 'annual', amount: 29_900 }));
    expect(await res.json()).toMatchObject({ applied: false });
    expect(await currentSub()).toBeUndefined();
    expect(await db.select().from(schema.payments)).toHaveLength(1);
    const [ev] = await db.select().from(schema.webhookEvents);
    expect(ev!.error).toBe('amount_too_low');
  });

  it('does not reward a payment in another currency', async () => {
    await t.webhook(charge({ currency: 'NGN' }));
    expect(await currentSub()).toBeUndefined();
    const [ev] = await db.select().from(schema.webhookEvents);
    expect(ev!.error).toBe('wrong_currency');
  });

  it('ignores charges without our metadata or for unknown users', async () => {
    await t.webhook(charge({ reference: 'X1', userId: 'not-a-uuid' })); // and no plan code either
    await t.webhook(charge({ reference: 'X2', userId: '00000000-0000-4000-8000-000000000000' }));
    expect(await currentSub()).toBeUndefined();
    const errors = (await db.select().from(schema.webhookEvents)).map(e => e.error).sort();
    expect(errors).toEqual(['missing_metadata', 'unknown_user']);
  });

  it('ignores charges whose status is not success', async () => {
    await t.webhook(charge({ status: 'failed' }));
    expect(await currentSub()).toBeUndefined();
  });

  it('accepts and stores event types it does not handle, without acting on them', async () => {
    const res = await t.webhook({ event: 'transfer.success', data: { id: 9, reference: 'T1' } });
    expect(await res.json()).toMatchObject({ ok: true, ignored: 'transfer.success' });
    const [ev] = await db.select().from(schema.webhookEvents);
    expect(ev!.processedAt).not.toBeNull();
  });
});

// ---------- recurring billing (P1-04) ----------

const renewal = (reference: string, over: { email?: string; plan?: string; amount?: number } = {}) => ({
  event: 'charge.success',
  data: {
    id: 7, reference, status: 'success', amount: over.amount ?? 29_900, currency: 'GHS',
    paid_at: '2026-12-05T12:00:00Z', metadata: '',
    plan: { plan_code: over.plan ?? 'PLN_monthly_test' },
    customer: { email: over.email ?? 'KWAME@example.com' }
  }
});
const subCreate = (code = 'SUB_abc') => ({
  event: 'subscription.create',
  data: { subscription_code: code, email_token: 'tok_123', status: 'active',
    plan: { plan_code: 'PLN_monthly_test' }, customer: { email: 'kwame@example.com' } }
});

describe('recurring subscriptions', () => {
  it('stores the subscription code and cancel token once Premium is paid', async () => {
    await t.webhook(charge());
    expect(await (await t.webhook(subCreate())).json()).toMatchObject({ applied: true });
    const sub = await currentSub();
    expect(sub).toMatchObject({ paystackSubscriptionCode: 'SUB_abc', paystackEmailToken: 'tok_123' });
  });

  it('asks Paystack to retry subscription.create that arrives before the payment', async () => {
    expect((await t.webhook(subCreate())).status).toBe(500);
    await t.webhook(charge());
    const retried = await t.webhook(subCreate());
    expect(retried.status).toBe(200);
    expect((await currentSub())!.paystackSubscriptionCode).toBe('SUB_abc');
  });

  it('extends Premium on a renewal that carries no metadata', async () => {
    await t.webhook(charge({ reference: 'R1' }));
    t.advance(29 * DAY);
    expect(await (await t.webhook(renewal('R2'))).json()).toMatchObject({ applied: true });
    expect((await currentSub())!.expiresAt!.getTime() - t.deps.now().getTime()).toBe(31 * DAY);
  });

  it('ignores renewals for plans that are not ours', async () => {
    await t.webhook(renewal('R9', { plan: 'PLN_someone_else' }));
    expect(await currentSub()).toBeUndefined();
  });

  it('stops at an underpaid renewal', async () => {
    await t.webhook(renewal('R9', { plan: 'PLN_annual_test', amount: 29_900 }));
    expect(await currentSub()).toBeUndefined();
  });

  it('marks the subscription cancelled when Paystack stops renewal, keeping access', async () => {
    const cookie = await login();
    await t.webhook(charge());
    await t.webhook(subCreate());
    await t.webhook({ event: 'subscription.not_renew', data: { subscription_code: 'SUB_abc' } });
    expect((await currentSub())!.status).toBe('cancelled');
    expect((await plan(cookie)).plan).toBe('premium');
    t.advance(31 * DAY); // past the paid period (and the 30-day login, so log in again)
    expect((await plan(await login())).plan).toBe('free');
  });

  it('logs failed renewal charges', async () => {
    await t.webhook(charge());
    await t.webhook(subCreate());
    await t.webhook({ event: 'invoice.payment_failed', data: { invoice_code: 'INV_1', subscription: { subscription_code: 'SUB_abc' } } });
    const actions = (await db.select().from(schema.auditLog)).map(a => a.action);
    expect(actions).toContain('renewal_failed');
  });

  it('will not start a second recurring subscription while one is active', async () => {
    const cookie = await login();
    await t.webhook(charge());
    await t.webhook(subCreate());
    expect((await t.call('/billing/checkout', { body: { billing: 'monthly' }, cookie })).status).toBe(409);
  });
});

describe('cancel', () => {
  it('stops renewal at Paystack and keeps Premium to the end of the period', async () => {
    const cookie = await login();
    await t.webhook(charge());
    await t.webhook(subCreate());
    const res = await t.call('/billing/cancel', { method: 'POST', cookie });
    expect(await res.json()).toMatchObject({ ok: true, status: 'cancelled' });
    expect(t.disabled).toEqual([{ code: 'SUB_abc', token: 'tok_123' }]);
    expect((await plan(cookie)).plan).toBe('premium');
  });

  it('stays active if Paystack could not be told, so the user is not charged after "cancelling"', async () => {
    const cookie = await login();
    await t.webhook(charge());
    await t.webhook(subCreate());
    t.paystack.failDisable = true;
    expect((await t.call('/billing/cancel', { method: 'POST', cookie })).status).toBe(502);
    expect((await currentSub())!.status).toBe('active');
  });

  it('cancels a one-off Premium without calling Paystack', async () => {
    const cookie = await login();
    await t.webhook(charge());
    expect((await t.call('/billing/cancel', { method: 'POST', cookie })).status).toBe(200);
    expect(t.disabled).toHaveLength(0);
  });

  it('refuses when there is nothing to cancel', async () => {
    const cookie = await login();
    expect((await t.call('/billing/cancel', { method: 'POST', cookie })).status).toBe(400);
  });
});

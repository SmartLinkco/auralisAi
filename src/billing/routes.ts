/**
 * P1-04 / P1-05 Paystack billing.
 *
 *  POST /billing/checkout   { billing: 'monthly' | 'annual' }  (login required)
 *       Starts a Paystack payment for the logged-in user at the server's price. When Paystack
 *       plan codes are configured, the payment starts a recurring subscription.
 *  POST /billing/cancel     (login required)
 *       Stops renewal. Premium continues until the paid period ends.
 *  POST /webhooks/paystack
 *       Paystack's server-to-server notices. Only signed events are accepted, each is stored
 *       once, and only charge.success grants Premium (through applyPayment).
 *
 * Event handling:
 *  charge.success          first payment (our metadata) or renewal (identified by plan code
 *                          and the customer's email) -> Premium granted or extended
 *  subscription.create     store the subscription code and cancellation token
 *  subscription.not_renew  user or Paystack stopped renewal -> cancelled, access to period end
 *  subscription.disable    subscription ended -> cancelled, access to period end
 *  invoice.payment_failed  renewal charge failed -> audit log; Premium lapses at expiry
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AuthEnv } from '../auth/routes.js';
import { auditLog, subscriptions, users, webhookEvents } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { log } from '../lib/observe.js';
import { applyPayment } from './applyPayment.js';
import { validPaystackSignature } from './paystack.js';
import { CURRENCY, isBilling, PLANS, type Billing } from './plans.js';

/**
 * method 'card': Paystack plan, renews automatically (Paystack can only re-charge cards).
 * method 'mobile_money': one payment for the period, no renewal (owner decision 2026-12-06).
 */
const checkoutSchema = z.object({
  billing: z.enum(['monthly', 'annual']),
  method: z.enum(['card', 'mobile_money']).default('card')
});

type PaystackData = {
  id?: number;
  reference?: string;
  invoice_code?: string;
  subscription_code?: string;
  email_token?: string;
  status?: string;
  amount?: number;
  currency?: string;
  paid_at?: string;
  metadata?: unknown;
  plan?: { plan_code?: string } | string | null;
  customer?: { email?: string };
  subscription?: { subscription_code?: string };
};
type PaystackEvent = { event?: string; data?: PaystackData };

/** Outcome stored on the webhook event; `retry` makes Paystack deliver it again later. */
class Retry extends Error {}

const readMetadata = (m: unknown): Record<string, unknown> => {
  if (typeof m === 'string') {
    try {
      return JSON.parse(m) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return m && typeof m === 'object' ? (m as Record<string, unknown>) : {};
};

export function billingRoutes(deps: Deps, requireSession: MiddlewareHandler<AuthEnv>) {
  const { db, paystack, limiter } = deps;
  const app = new Hono<AuthEnv>();

  const billingForPlan = (data: PaystackData): Billing | undefined => {
    const code = typeof data.plan === 'object' && data.plan ? data.plan.plan_code : undefined;
    if (!code) return undefined;
    return (Object.keys(paystack.planCodes) as Billing[]).find(b => paystack.planCodes[b] === code);
  };

  const userByEmail = async (email: string | undefined) => {
    if (!email) return undefined;
    const [u] = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`)
      .limit(1);
    return u?.id;
  };

  const currentSubscription = async (userId: string) => {
    const [s] = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, userId), sql`${subscriptions.status} in ('active', 'cancelled')`))
      .limit(1);
    return s;
  };

  // ---------- checkout and cancel ----------

  const checkedPlans = new Set<string>();
  app.post('/billing/checkout', requireSession, async c => {
    if (!paystack.secretKey) return c.json({ ok: false, error: 'billing_unavailable' }, 503);
    const user = c.get('user');
    const r = await limiter.hit(`checkout:${user.id}`, 10, 3600);
    if (!r.allowed) return c.json({ ok: false, error: 'rate_limited', retryAfter: r.retryAfter }, 429);

    const parsed = checkoutSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_plan' }, 400);
    const { billing, method } = parsed.data;

    // A second recurring subscription would charge the user twice.
    const current = await currentSubscription(user.id);
    if (current?.status === 'active' && current.paystackSubscriptionCode && current.expiresAt && current.expiresAt > deps.now()) {
      return c.json({ ok: false, error: 'already_subscribed', expiresAt: current.expiresAt }, 409);
    }

    // A plan code from an old price would charge the old amount, which applyPayment then
    // refuses as too low: the customer would pay and get nothing. Checked once per plan code.
    const planCode = method === 'card' ? paystack.planCodes[billing] : undefined;
    if (planCode && paystack.planAmount && !checkedPlans.has(planCode)) {
      try {
        const p = await paystack.planAmount(planCode);
        if (p.amountMinor !== PLANS[billing].amountMinor || p.currency !== CURRENCY) {
          log('error', 'paystack plan price mismatch', { billing, planCode, plan: p, expected: PLANS[billing].amountMinor });
          await deps.alert('paystack_plan_mismatch', `Paystack ${billing} plan charges ${p.currency} ${p.amountMinor / 100}, site price is ${CURRENCY} ${PLANS[billing].amountMinor / 100}: checkout is blocked`, { billing, planCode });
          return c.json({ ok: false, error: 'billing_unavailable' }, 503);
        }
        checkedPlans.add(planCode);
      } catch (err) {
        log('error', 'paystack plan lookup failed', { planCode, err });
        return c.json({ ok: false, error: 'payment_provider_error' }, 502);
      }
    }

    const reference = `AUR_${randomUUID()}`;
    try {
      const { authorizationUrl } = await paystack.initialize({
        email: user.email,
        amountMinor: PLANS[billing].amountMinor,
        currency: CURRENCY,
        reference,
        metadata: { userId: user.id, billing, method },
        planCode,
        channels: [method],
        callbackUrl: deps.appUrl ? `${deps.appUrl}/dashboard.html?payment=processing` : undefined
      });
      return c.json({ ok: true, reference, authorizationUrl, recurring: Boolean(planCode) });
    } catch (err) {
      log('error', 'paystack checkout failed', { userId: user.id, err });
      await deps.alert('paystack_checkout', 'Paystack checkout is failing: users cannot pay', {
        error: err instanceof Error ? err.message : String(err)
      });
      return c.json({ ok: false, error: 'payment_provider_error' }, 502);
    }
  });

  app.post('/billing/cancel', requireSession, async c => {
    const user = c.get('user');
    const sub = await currentSubscription(user.id);
    if (!sub || sub.plan !== 'premium' || !sub.expiresAt || sub.expiresAt <= deps.now()) {
      return c.json({ ok: false, error: 'no_active_subscription' }, 400);
    }
    if (sub.status === 'cancelled') return c.json({ ok: true, status: 'cancelled', accessUntil: sub.expiresAt });

    if (sub.paystackSubscriptionCode) {
      if (!sub.paystackEmailToken) return c.json({ ok: false, error: 'cancel_unavailable' }, 409);
      try {
        await paystack.disableSubscription(sub.paystackSubscriptionCode, sub.paystackEmailToken);
      } catch (err) {
        // Don't mark it cancelled here if Paystack would still charge the card.
        log('error', 'paystack disable failed', { userId: user.id, err });
        await deps.alert('paystack_cancel', 'Cancelling a subscription at Paystack failed', {
          userId: user.id,
          error: err instanceof Error ? err.message : String(err)
        });
        return c.json({ ok: false, error: 'payment_provider_error' }, 502);
      }
    }
    await db.update(subscriptions).set({ status: 'cancelled', updatedAt: deps.now() }).where(eq(subscriptions.id, sub.id));
    await db.insert(auditLog).values({ actorUserId: user.id, action: 'subscription_cancelled', details: { subscriptionId: sub.id } });
    return c.json({ ok: true, status: 'cancelled', accessUntil: sub.expiresAt });
  });

  // ---------- webhook ----------

  /** Returns the error to store on the event (null = handled cleanly). Throw Retry to ask Paystack to resend. */
  async function handle(type: string, data: PaystackData): Promise<string | null> {
    switch (type) {
      case 'charge.success': {
        if (data.status !== 'success' || !data.reference || typeof data.amount !== 'number' || !data.currency) {
          return 'incomplete_charge';
        }
        const meta = readMetadata(data.metadata);
        let userId = typeof meta.userId === 'string' && z.uuid().safeParse(meta.userId).success ? meta.userId : undefined;
        let billing: Billing | undefined = isBilling(meta.billing) ? meta.billing : undefined;
        if (!userId || !billing) {
          // Renewals carry no metadata: recognise our plan, then the customer.
          billing = billingForPlan(data);
          if (!billing) return 'missing_metadata';
          userId = await userByEmail(data.customer?.email);
        } else {
          const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
          userId = u?.id;
        }
        if (!userId) return 'unknown_user';
        const result = await applyPayment(
          db,
          {
            userId,
            billing,
            reference: data.reference,
            amountMinor: data.amount,
            currency: data.currency,
            paidAt: data.paid_at ? new Date(data.paid_at) : deps.now(),
            raw: data
          },
          deps.now()
        );
        return result.applied || result.reason === 'duplicate_reference' ? null : result.reason;
      }

      case 'subscription.create': {
        if (!data.subscription_code || !billingForPlan(data)) return 'unknown_plan';
        const userId = await userByEmail(data.customer?.email);
        if (!userId) return 'unknown_user';
        const sub = await currentSubscription(userId);
        // Paystack may send this before charge.success: retry until the payment has landed.
        if (!sub || sub.plan !== 'premium') throw new Retry('subscription_before_payment');
        await db
          .update(subscriptions)
          .set({
            paystackSubscriptionCode: data.subscription_code,
            paystackEmailToken: data.email_token ?? null,
            updatedAt: deps.now()
          })
          .where(eq(subscriptions.id, sub.id));
        return null;
      }

      case 'subscription.not_renew':
      case 'subscription.disable': {
        if (!data.subscription_code) return 'missing_subscription_code';
        const updated = await db
          .update(subscriptions)
          .set({ status: 'cancelled', updatedAt: deps.now() })
          .where(and(eq(subscriptions.paystackSubscriptionCode, data.subscription_code), eq(subscriptions.status, 'active')))
          .returning({ userId: subscriptions.userId });
        if (updated[0]) {
          await db.insert(auditLog).values({
            actorUserId: updated[0].userId,
            action: 'subscription_cancelled',
            details: { by: 'paystack', event: type }
          });
        }
        return null; // already cancelled or unknown: nothing to do
      }

      case 'invoice.payment_failed': {
        const code = data.subscription?.subscription_code;
        const [sub] = code
          ? await db.select().from(subscriptions).where(eq(subscriptions.paystackSubscriptionCode, code)).limit(1)
          : [];
        if (!sub) return 'unknown_subscription';
        await db.insert(auditLog).values({
          actorUserId: sub.userId,
          action: 'renewal_failed',
          details: { subscriptionCode: code, invoice: data.invoice_code ?? null }
        });
        return null;
      }

      default:
        return 'ignored';
    }
  }

  app.post('/webhooks/paystack', async c => {
    if (!paystack.secretKey) return c.json({ ok: false, error: 'billing_unavailable' }, 503);
    const raw = await c.req.text();
    if (!validPaystackSignature(paystack.secretKey, raw, c.req.header('x-paystack-signature'))) {
      return c.json({ ok: false, error: 'bad_signature' }, 401);
    }

    let body: PaystackEvent;
    try {
      body = JSON.parse(raw) as PaystackEvent;
    } catch {
      return c.json({ ok: false, error: 'bad_json' }, 400);
    }
    const type = body.event ?? 'unknown';
    const data = body.data ?? {};
    const id = data.reference ?? data.invoice_code ?? data.subscription_code ?? data.id ?? 'none';
    const eventKey = `${type}:${id}`;

    // Store first: a redelivered event finds the row and is not processed twice.
    const [inserted] = await db
      .insert(webhookEvents)
      .values({ provider: 'paystack', eventKey, eventType: type, payload: body })
      .onConflictDoNothing()
      .returning({ id: webhookEvents.id });
    let eventId = inserted?.id;
    if (!eventId) {
      const [existing] = await db
        .select({ id: webhookEvents.id, processedAt: webhookEvents.processedAt })
        .from(webhookEvents)
        .where(and(eq(webhookEvents.provider, 'paystack'), eq(webhookEvents.eventKey, eventKey)))
        .limit(1);
      if (!existing || existing.processedAt) return c.json({ ok: true, duplicate: true });
      eventId = existing.id; // an earlier attempt didn't finish: try again
    }

    try {
      const error = await handle(type, data);
      await db.update(webhookEvents).set({ processedAt: deps.now(), error }).where(eq(webhookEvents.id, eventId));
      if (error === 'ignored') return c.json({ ok: true, ignored: type });
      return c.json({ ok: true, applied: error === null });
    } catch (err) {
      if (!(err instanceof Retry)) {
        log('error', 'paystack webhook failed', { eventKey, err });
        await deps.alert('paystack_webhook', `Paystack webhook ${type} failed: a payment may not have been applied`, {
          eventKey,
          error: err instanceof Error ? err.message : String(err)
        });
      }
      await db
        .update(webhookEvents)
        .set({ error: String(err instanceof Retry ? err.message : err).slice(0, 500) })
        .where(eq(webhookEvents.id, eventId));
      return c.json({ ok: false, error: 'processing_failed' }, 500); // Paystack retries
    }
  });

  return app;
}

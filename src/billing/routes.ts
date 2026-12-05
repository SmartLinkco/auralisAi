/**
 * P1-05 Paystack billing.
 *
 *  POST /billing/checkout   { billing: 'monthly' | 'annual' }  (login required)
 *       Starts a Paystack payment for the logged-in user and returns its payment page URL.
 *       The price comes from the server, never from the browser.
 *  POST /webhooks/paystack
 *       Paystack's server-to-server notice. Only signed events are accepted; each event is
 *       stored once, and Premium is granted only by charge.success through applyPayment().
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AuthEnv } from '../auth/routes';
import { users, webhookEvents } from '../db/schema';
import type { Deps } from '../deps';
import { applyPayment } from './applyPayment';
import { validPaystackSignature } from './paystack';
import { CURRENCY, isBilling, PLANS } from './plans';

const checkoutSchema = z.object({ billing: z.enum(['monthly', 'annual']) });

type PaystackEvent = {
  event?: string;
  data?: {
    id?: number;
    reference?: string;
    status?: string;
    amount?: number;
    currency?: string;
    paid_at?: string;
    metadata?: unknown;
    customer?: { email?: string };
  };
};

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

  app.post('/billing/checkout', requireSession, async c => {
    if (!paystack.secretKey) return c.json({ ok: false, error: 'billing_unavailable' }, 503);
    const user = c.get('user');
    const r = await limiter.hit(`checkout:${user.id}`, 10, 3600);
    if (!r.allowed) return c.json({ ok: false, error: 'rate_limited', retryAfter: r.retryAfter }, 429);

    const parsed = checkoutSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_plan' }, 400);
    const { billing } = parsed.data;

    const reference = `AUR_${randomUUID()}`;
    try {
      const { authorizationUrl } = await paystack.initialize({
        email: user.email,
        amountMinor: PLANS[billing].amountMinor,
        currency: CURRENCY,
        reference,
        metadata: { userId: user.id, billing },
        callbackUrl: deps.appUrl ? `${deps.appUrl}/dashboard.html?payment=processing` : undefined
      });
      return c.json({ ok: true, reference, authorizationUrl });
    } catch (err) {
      console.error('Paystack checkout failed', err);
      return c.json({ ok: false, error: 'payment_provider_error' }, 502);
    }
  });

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
    const eventKey = `${type}:${data.reference ?? data.id ?? 'none'}`;

    // Store first: a retried delivery finds the row and is not processed twice.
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
        .where(eq(webhookEvents.eventKey, eventKey))
        .limit(1);
      if (!existing || existing.processedAt) return c.json({ ok: true, duplicate: true });
      eventId = existing.id; // an earlier attempt failed part-way: try again
    }

    const finish = (error: string | null) =>
      db.update(webhookEvents).set({ processedAt: deps.now(), error }).where(eq(webhookEvents.id, eventId!));

    if (type !== 'charge.success') {
      await finish(null);
      return c.json({ ok: true, ignored: type });
    }

    try {
      const meta = readMetadata(data.metadata);
      const userId = typeof meta.userId === 'string' ? meta.userId : '';
      const billing = meta.billing;
      if (data.status !== 'success' || !data.reference || typeof data.amount !== 'number' || !data.currency) {
        await finish('incomplete_charge');
        return c.json({ ok: true, applied: false });
      }
      if (!z.uuid().safeParse(userId).success || !isBilling(billing)) {
        await finish('missing_metadata');
        return c.json({ ok: true, applied: false });
      }
      const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
      if (!user) {
        await finish('unknown_user');
        return c.json({ ok: true, applied: false });
      }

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
      await finish(result.applied || result.reason === 'duplicate_reference' ? null : result.reason);
      return c.json({ ok: true, applied: result.applied });
    } catch (err) {
      console.error('Paystack webhook failed', err);
      await db
        .update(webhookEvents)
        .set({ error: String(err).slice(0, 500) })
        .where(eq(webhookEvents.id, eventId));
      return c.json({ ok: false, error: 'processing_failed' }, 500); // Paystack retries
    }
  });

  return app;
}

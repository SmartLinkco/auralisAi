import { and, eq, sql } from 'drizzle-orm';
import { auditLog, payments, subscriptions } from '../db/schema.js';
import type { Db } from '../deps.js';
import { CURRENCY, PLANS, type Billing } from './plans.js';

export interface PaidCharge {
  userId: string;
  billing: Billing;
  reference: string;
  amountMinor: number;
  currency: string;
  paidAt: Date;
  raw: unknown;
}

export type ApplyResult =
  | { applied: true; expiresAt: Date }
  | { applied: false; reason: 'duplicate_reference' | 'wrong_currency' | 'amount_too_low' };

/**
 * Records a successful charge and grants Premium, atomically. The unique payment reference is
 * the idempotency gate: a reference already recorded changes nothing, so retried or replayed
 * webhooks can never extend a subscription twice.
 *
 * Paying while Premium is still running adds the new period on top of the remaining time.
 */
export async function applyPayment(db: Db, charge: PaidCharge, now: Date): Promise<ApplyResult> {
  return db.transaction(async tx => {
    const [payment] = await tx
      .insert(payments)
      .values({
        userId: charge.userId,
        reference: charge.reference,
        amountMinor: charge.amountMinor,
        currency: charge.currency,
        status: 'success',
        paidAt: charge.paidAt,
        raw: charge.raw
      })
      .onConflictDoNothing()
      .returning({ id: payments.id });
    if (!payment) return { applied: false, reason: 'duplicate_reference' } as const;

    // The money is recorded either way (for accounting and refunds), but only a correct
    // payment grants Premium.
    if (charge.currency !== CURRENCY) return { applied: false, reason: 'wrong_currency' } as const;
    const plan = PLANS[charge.billing];
    if (charge.amountMinor < plan.amountMinor) return { applied: false, reason: 'amount_too_low' } as const;

    const [current] = await tx
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, charge.userId), sql`${subscriptions.status} in ('active', 'cancelled')`))
      .for('update')
      .limit(1);

    const periodMs = plan.days * 864e5;
    let expiresAt: Date;

    if (current?.plan === 'premium' && current.expiresAt && current.expiresAt > now) {
      expiresAt = new Date(current.expiresAt.getTime() + periodMs);
      await tx
        .update(subscriptions)
        .set({ status: 'active', billing: charge.billing, expiresAt, updatedAt: now })
        .where(eq(subscriptions.id, current.id));
    } else {
      if (current) {
        await tx.update(subscriptions).set({ status: 'expired', updatedAt: now }).where(eq(subscriptions.id, current.id));
      }
      expiresAt = new Date(now.getTime() + periodMs);
      await tx.insert(subscriptions).values({
        userId: charge.userId,
        plan: 'premium',
        billing: charge.billing,
        status: 'active',
        startedAt: now,
        expiresAt
      });
    }

    await tx.insert(auditLog).values({
      actorUserId: charge.userId,
      action: 'premium_granted',
      details: { reference: charge.reference, billing: charge.billing, expiresAt: expiresAt.toISOString() }
    });
    return { applied: true, expiresAt } as const;
  });
}

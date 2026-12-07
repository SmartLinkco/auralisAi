import { and, eq, sql } from 'drizzle-orm';
import { auditLog, sessions, subscriptions, users } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { log } from '../lib/observe.js';

export type DeleteOutcome = 'deleted' | 'not_found' | 'cancel_unavailable' | 'payment_provider_error';

/**
 * Deletes a member account: stops a Paystack card renewal first (if Paystack can't be told, the
 * account is kept rather than go on charging someone whose account is gone), then removes the
 * personal data. The row stays for payment records; the email is freed for a new signup.
 */
export async function deleteAccount(
  deps: Deps,
  userId: string,
  actor: { userId?: string; adminId?: string; reason?: string }
): Promise<DeleteOutcome> {
  const { db } = deps;
  const [user] = await db.select({ id: users.id, status: users.status }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user || user.status === 'deleted') return 'not_found';
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, userId), sql`${subscriptions.status} in ('active', 'cancelled')`))
    .limit(1);
  if (sub?.status === 'active' && sub.paystackSubscriptionCode) {
    if (!sub.paystackEmailToken) return 'cancel_unavailable';
    try {
      await deps.paystack.disableSubscription(sub.paystackSubscriptionCode, sub.paystackEmailToken);
    } catch (err) {
      log('error', 'paystack disable on delete failed', { userId, err });
      return 'payment_provider_error';
    }
  }
  const now = deps.now();
  await db.transaction(async tx => {
    if (sub) await tx.update(subscriptions).set({ status: 'cancelled', updatedAt: now }).where(eq(subscriptions.id, sub.id));
    await tx
      .update(users)
      .set({
        email: `deleted+${userId}@deleted.invalid`,
        name: '',
        phone: null,
        status: 'deleted',
        signalEmails: false,
        signalSms: false,
        deletedAt: now,
        updatedAt: now
      })
      .where(eq(users.id, userId));
    await tx.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.userId, userId), sql`${sessions.revokedAt} is null`));
    await tx.insert(auditLog).values({
      action: actor.adminId ? 'admin.member_deleted' : 'account_deleted',
      actorUserId: actor.userId ?? null,
      actorAdminId: actor.adminId ?? null,
      details: actor.adminId ? { userId, reason: actor.reason } : {}
    });
  });
  return 'deleted';
}

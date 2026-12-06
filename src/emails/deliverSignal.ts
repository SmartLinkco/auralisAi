/**
 * Emails a saved signal or tip to subscribers (P1-06). Called by the signal job (P1-08).
 *
 * Who gets it (same rules as the live Apps Script site):
 *  - Premium (paid time remaining): every signal and tip
 *  - Free: tips, plus the first trade signal of each day (UTC, which is Ghana time)
 *  - nobody who unsubscribed from signal emails, and no suspended or deleted accounts
 *
 * Each (signal, user, 'email') delivery row is claimed before sending, so running this twice,
 * or two jobs at once, never emails anyone twice. Claims for a batch that fails to send are
 * released so a later run can retry them.
 */
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { signalDeliveries, signals, subscriptions, users } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { log } from '../lib/observe.js';
import { signalEmail } from './templates.js';
import { unsubscribeUrl } from './unsubscribe.js';

const BATCH = 100;

export interface DeliveryResult {
  sent: number;
  skippedFreeLimit: number;
  alreadySent: number;
  failed: number;
}

export async function deliverSignal(deps: Deps, signalId: string): Promise<DeliveryResult> {
  const { db } = deps;
  const now = deps.now();
  const result: DeliveryResult = { sent: 0, skippedFreeLimit: 0, alreadySent: 0, failed: 0 };

  const [signal] = await db.select().from(signals).where(eq(signals.id, signalId)).limit(1);
  if (!signal) throw new Error(`Signal ${signalId} not found`);
  if (signal.status === 'rejected') return result;

  const recipients = await db
    .select({
      id: users.id,
      email: users.email,
      premium: sql<boolean>`coalesce(${subscriptions.plan} = 'premium' and ${subscriptions.expiresAt} > ${now}, false)`
    })
    .from(users)
    .leftJoin(
      subscriptions,
      and(eq(subscriptions.userId, users.id), sql`${subscriptions.status} in ('active', 'cancelled')`)
    )
    .where(and(eq(users.status, 'active'), eq(users.signalEmails, true)));

  let eligible = recipients;
  if (signal.type === 'signal') {
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const free = recipients.filter(r => !r.premium).map(r => r.id);
    const hadOneToday = new Set<string>();
    if (free.length) {
      const rows = await db
        .selectDistinct({ userId: signalDeliveries.userId })
        .from(signalDeliveries)
        .innerJoin(signals, eq(signals.id, signalDeliveries.signalId))
        .where(
          and(
            inArray(signalDeliveries.userId, free),
            eq(signalDeliveries.channel, 'email'),
            eq(signals.type, 'signal'),
            gte(signalDeliveries.sentAt, dayStart),
            sql`${signalDeliveries.signalId} <> ${signal.id}`
          )
        );
      rows.forEach(r => hadOneToday.add(r.userId));
    }
    eligible = recipients.filter(r => r.premium || !hadOneToday.has(r.id));
    result.skippedFreeLimit = recipients.length - eligible.length;
  }

  for (let i = 0; i < eligible.length; i += BATCH) {
    const chunk = eligible.slice(i, i + BATCH);
    const claimed = await db
      .insert(signalDeliveries)
      .values(chunk.map(r => ({ signalId: signal.id, userId: r.id, channel: 'email', sentAt: now })))
      .onConflictDoNothing()
      .returning({ userId: signalDeliveries.userId });
    const claimedIds = new Set(claimed.map(c => c.userId));
    result.alreadySent += chunk.length - claimedIds.size;
    const toSend = chunk.filter(r => claimedIds.has(r.id));
    if (!toSend.length) continue;

    try {
      await deps.mailer.sendBatch(
        toSend.map(r =>
          signalEmail(r.email, signal, {
            dashboard: `${deps.appUrl ?? ''}/dashboard.html`,
            unsubscribe: unsubscribeUrl(deps, r.id)
          })
        )
      );
      result.sent += toSend.length;
    } catch (err) {
      log('error', 'signal email batch failed', { signalId: signal.id, recipients: toSend.length, err });
      await db
        .delete(signalDeliveries)
        .where(
          and(
            eq(signalDeliveries.signalId, signal.id),
            eq(signalDeliveries.channel, 'email'),
            inArray(signalDeliveries.userId, toSend.map(r => r.id))
          )
        );
      result.failed += toSend.length;
    }
  }
  return result;
}

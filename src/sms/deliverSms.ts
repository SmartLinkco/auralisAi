/**
 * Texts a published trade signal to Premium subscribers (the pricing page promises Premium
 * signals by email and SMS). Free users and tips get no SMS: tips do not fit one message.
 *
 * Same safety as email: each (signal, user, 'sms') delivery row is claimed before sending, so
 * nobody is texted twice; claims of a batch that fails are released.
 */
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { signalDeliveries, signals, subscriptions, users } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { log } from '../lib/observe.js';
import { normalizePhone } from '../services/sms.js';

const BATCH = 100; // Kalert allows 100 requests a minute; one batch is one request

export interface SmsDeliveryResult {
  sent: number;
  invalidPhone: number;
  alreadySent: number;
  failed: number;
  error?: string;
}

const fmt = (v: string | null) => (v === null ? '' : String(Number(v)));

/** One SMS segment (160 characters, plain ASCII so it is not sent as costlier Unicode). */
export function signalSms(
  s: {
    pair: string | null;
    direction: string | null;
    entry: string | null;
    stopLoss: string | null;
    takeProfit: string | null;
    confidence: number | null;
  },
  appUrl?: string
) {
  const core =
    `Auralis ${s.direction} ${s.pair} @${fmt(s.entry)} SL ${fmt(s.stopLoss)} TP ${fmt(s.takeProfit)}` +
    (s.confidence === null ? '' : ` Conf ${s.confidence}%`) +
    '. Not advice; trade at your own risk.';
  const site = appUrl ? ` ${appUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}/dashboard.html` : '';
  return (core + site).length <= 160 ? core + site : core.slice(0, 160);
}

export async function deliverSignalSms(deps: Deps, signalId: string): Promise<SmsDeliveryResult> {
  const result: SmsDeliveryResult = { sent: 0, invalidPhone: 0, alreadySent: 0, failed: 0 };
  if (!deps.sms) return result;
  const { db } = deps;
  const now = deps.now();

  const [signal] = await db.select().from(signals).where(eq(signals.id, signalId)).limit(1);
  if (!signal) throw new Error(`Signal ${signalId} not found`);
  if (signal.type !== 'signal' || signal.status === 'rejected') return result;

  const rows = await db
    .select({ id: users.id, phone: users.phone })
    .from(users)
    .innerJoin(subscriptions, eq(subscriptions.userId, users.id))
    .where(
      and(
        eq(users.status, 'active'),
        eq(users.signalSms, true),
        isNotNull(users.phone),
        sql`${subscriptions.status} in ('active', 'cancelled')`,
        eq(subscriptions.plan, 'premium'),
        sql`${subscriptions.expiresAt} > ${now}`
      )
    );

  // one text per number, even if two accounts share it
  const byPhone = new Map<string, string>();
  for (const r of rows) {
    const phone = normalizePhone(r.phone);
    if (!phone) result.invalidPhone++;
    else if (!byPhone.has(phone)) byPhone.set(phone, r.id);
  }
  const eligible = [...byPhone].map(([phone, id]) => ({ id, phone }));
  const body = signalSms(signal, deps.appUrl);

  for (let i = 0; i < eligible.length; i += BATCH) {
    const chunk = eligible.slice(i, i + BATCH);
    const claimed = await db
      .insert(signalDeliveries)
      .values(chunk.map(r => ({ signalId: signal.id, userId: r.id, channel: 'sms', sentAt: now })))
      .onConflictDoNothing()
      .returning({ userId: signalDeliveries.userId });
    const ids = new Set(claimed.map(c => c.userId));
    result.alreadySent += chunk.length - ids.size;
    const toSend = chunk.filter(r => ids.has(r.id));
    if (!toSend.length) continue;
    try {
      await deps.sms.send(
        toSend.map(r => r.phone),
        body
      );
      result.sent += toSend.length;
    } catch (err) {
      result.error = err instanceof Error ? err.message : String(err);
      log('error', 'signal sms batch failed', { signalId: signal.id, recipients: toSend.length, err });
      await db
        .delete(signalDeliveries)
        .where(
          and(
            eq(signalDeliveries.signalId, signal.id),
            eq(signalDeliveries.channel, 'sms'),
            inArray(
              signalDeliveries.userId,
              toSend.map(r => r.id)
            )
          )
        );
      result.failed += toSend.length;
    }
  }
  return result;
}

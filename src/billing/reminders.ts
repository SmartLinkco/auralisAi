/**
 * Renewal reminders: members whose Premium won't renew automatically are reminded before it ends,
 * and everyone is told when it has ended.
 *
 *   GET|POST /cron/reminders     Authorization: Bearer <CRON_SECRET> (QStash, hourly at :50)
 *
 * Who gets what (one message per subscription per run, the most urgent that applies):
 *   7d     annual plans, 7 days before the end         email
 *   3d     3 days before                               email
 *   1d     about a day before (within 30 hours)        email + SMS (if they take signal SMS)
 *   ended  after the end (card plans: 12 hours after,  email
 *          so a late renewal charge isn't mistaken for a failure)
 * Before the end, only plans that won't renew: paid by mobile money, or card renewal cancelled.
 * A card plan that renews gets nothing unless its renewal fails and Premium ends.
 *
 * Messages go out between 08:00 and 20:00 Ghana time (GMT) only. Each reminder is claimed in
 * billing_reminders before it is sent, so it goes once per period even if runs overlap; a failed
 * email releases its claim and is tried again next run. Renewing moves expires_at, which starts
 * a new set of reminders for the new period.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, inArray, isNull, lte } from 'drizzle-orm';
import { Hono } from 'hono';
import { auditLog, billingReminders, subscriptions, tradingAccounts, users } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { renewalReminderEmail, renewalReminderSms, type RenewalReminderData } from '../emails/templates.js';
import { log } from '../lib/observe.js';
import { normalizePhone } from '../services/sms.js';

const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** Sending hours, UTC (Ghana is GMT all year). */
export const QUIET = { from: 20, to: 8 };
/** The "1 day" reminder goes once less than this is left (wide enough to always land in daytime). */
const ONE_DAY_WITHIN = 30 * HOUR;
/** Card plans: wait this long after the end for Paystack's renewal before saying it ended. */
const CARD_GRACE = 12 * HOUR;
/** Plans that ended longer ago than this are left alone (no backlog of old news). */
const ENDED_WITHIN = 3 * DAY;
const MAX_PER_RUN = 300;

type Kind = RenewalReminderData['kind'];

export function reminderKind(
  s: { status: string; billing: string | null; expiresAt: Date; paystackSubscriptionCode: string | null },
  now: Date
): Kind | null {
  const left = s.expiresAt.getTime() - now.getTime();
  const renewsByCard = s.status === 'active' && s.paystackSubscriptionCode !== null;
  if (left <= 0) {
    if (-left > ENDED_WITHIN) return null;
    if (renewsByCard && -left < CARD_GRACE) return null;
    return 'ended';
  }
  if (renewsByCard) return null;
  if (left <= ONE_DAY_WITHIN) return '1d';
  if (left <= 3 * DAY) return '3d';
  if (s.billing === 'annual' && left <= 7 * DAY) return '7d';
  return null;
}

const GH = 'Africa/Accra';
const dayNumber = (d: Date) => Math.floor(new Date(d.toLocaleString('en-US', { timeZone: GH })).getTime() / DAY);

/** "today", "tomorrow" or "in 3 days", by Ghana calendar days. */
export function whenText(end: Date, now: Date) {
  const days = dayNumber(end) - dayNumber(now);
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
}

const shortDate = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: GH });
const clock = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: GH });

export async function runRenewalReminders(deps: Deps) {
  const { db } = deps;
  const now = deps.now();
  const hour = now.getUTCHours();
  if (hour >= QUIET.from || hour < QUIET.to) return { outcome: 'quiet_hours' as const, sent: 0, sms: 0, failed: 0 };

  const rows = await db
    .select({
      id: subscriptions.id,
      userId: subscriptions.userId,
      status: subscriptions.status,
      billing: subscriptions.billing,
      expiresAt: subscriptions.expiresAt,
      paystackSubscriptionCode: subscriptions.paystackSubscriptionCode,
      email: users.email,
      name: users.name,
      phone: users.phone,
      signalSms: users.signalSms
    })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .where(
      and(
        eq(subscriptions.plan, 'premium'),
        inArray(subscriptions.status, ['active', 'cancelled']),
        gt(subscriptions.expiresAt, new Date(now.getTime() - ENDED_WITHIN)),
        lte(subscriptions.expiresAt, new Date(now.getTime() + 7 * DAY)),
        eq(users.status, 'active'),
        isNull(users.deletedAt)
      )
    )
    .orderBy(subscriptions.expiresAt)
    .limit(MAX_PER_RUN);

  let sent = 0;
  let sms = 0;
  let failed = 0;
  const base = deps.appUrl ?? '';
  for (const r of rows) {
    const expiresAt = r.expiresAt!;
    const kind = reminderKind({ ...r, expiresAt }, now);
    if (!kind) continue;
    const billing = r.billing === 'annual' ? 'annual' : 'monthly';

    const [claim] = await db
      .insert(billingReminders)
      .values({ subscriptionId: r.id, userId: r.userId, kind, periodEnd: expiresAt })
      .onConflictDoNothing()
      .returning({ id: billingReminders.id });
    if (!claim) continue; // already sent for this period

    const autotrade =
      kind === '3d' || kind === '1d' || kind === 'ended'
        ? Boolean(
            (
              await db
                .select({ id: tradingAccounts.id })
                .from(tradingAccounts)
                .where(and(eq(tradingAccounts.userId, r.userId), eq(tradingAccounts.enabled, true), isNull(tradingAccounts.revokedAt)))
                .limit(1)
            ).length
          )
        : false;
    const reason: RenewalReminderData['reason'] =
      r.status === 'cancelled' ? 'cancelled' : r.paystackSubscriptionCode ? 'card_failed' : 'mobile_money';
    const link = `${base}/dashboard?upgrade=${billing}`;
    const when = whenText(expiresAt, now);
    const data: RenewalReminderData = {
      name: r.name.split(' ')[0] ?? '',
      kind,
      when,
      endsAt: `${shortDate(expiresAt)} at ${clock(expiresAt)} GMT`,
      billing,
      reason,
      autotrade
    };

    try {
      await deps.mailer.send(renewalReminderEmail(r.email, data, link));
      sent++;
    } catch (e) {
      failed++;
      await db.delete(billingReminders).where(eq(billingReminders.id, claim.id)); // try again next run
      log('error', 'renewal_reminder_email_failed', { subscriptionId: r.id, kind, error: String(e).slice(0, 200) });
      continue;
    }

    const to = kind === '1d' && deps.sms && r.signalSms ? normalizePhone(r.phone) : null;
    if (to) {
      try {
        await deps.sms!.send([to], renewalReminderSms(when, shortDate(expiresAt), link));
        await db.update(billingReminders).set({ sms: true }).where(eq(billingReminders.id, claim.id));
        sms++;
      } catch (e) {
        log('error', 'renewal_reminder_sms_failed', { subscriptionId: r.id, error: String(e).slice(0, 200) });
      }
    }
  }

  if (sent || failed) {
    await db.insert(auditLog).values({ action: 'renewal_reminders', details: { sent, sms, failed } });
  }
  if (failed) await deps.alert('renewal_reminders', `${failed} renewal reminder email(s) failed; they will be retried next hour.`, { sent, failed });
  return { outcome: 'ran' as const, sent, sms, failed };
}

const digest = (v: string) => createHash('sha256').update(v).digest();

export function reminderRoutes(deps: Deps) {
  const app = new Hono();
  app.on(['GET', 'POST'], '/cron/reminders', async c => {
    if (!deps.cronSecret) return c.json({ ok: false, error: 'cron_not_configured' }, 503);
    if (!timingSafeEqual(digest(c.req.header('authorization') ?? ''), digest(`Bearer ${deps.cronSecret}`))) {
      return c.json({ ok: false, error: 'unauthorized' }, 401);
    }
    return c.json({ ok: true, ...(await runRenewalReminders(deps)) });
  });
  return app;
}

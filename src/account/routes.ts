/**
 * Account routes used by the website (P1-12):
 *
 *  GET  /signals?limit=20      signals the user's plan allows, newest first
 *                              (Free: tips plus the first trade signal of each UTC day)
 *  POST /me/delete             deletes the account (stops Paystack renewal first)
 *  POST /enterprise/inquiry    enterprise contact form, emailed to ENQUIRY_EMAIL
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AuthEnv } from '../auth/routes.js';
import { auditLog, sessions, signalOutcomes, signals, subscriptions, users } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { log } from '../lib/observe.js';

const enquirySchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(254),
  company: z.string().trim().min(1).max(150),
  phone: z.string().trim().max(30).optional().default(''),
  type: z.string().trim().max(50).optional().default(''),
  users: z.string().trim().max(50).optional().default(''),
  message: z.string().trim().max(3000).optional().default('')
});

export function accountRoutes(deps: Deps, requireSession: MiddlewareHandler<AuthEnv>) {
  const { db } = deps;
  const app = new Hono<AuthEnv>();

  const currentPlan = async (userId: string) => {
    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, userId), sql`${subscriptions.status} in ('active', 'cancelled')`))
      .limit(1);
    return { sub, premium: sub?.plan === 'premium' && sub.expiresAt !== null && sub.expiresAt > deps.now() };
  };

  app.get('/signals', requireSession, async c => {
    const limit = Math.max(1, Math.min(100, Number.parseInt(c.req.query('limit') ?? '', 10) || 20));
    const { premium } = await currentPlan(c.get('user').id);
    // Free users skip later signals of a day, so read further back to fill the page.
    const rows = await db
      .select({ s: signals, o: signalOutcomes })
      .from(signals)
      .leftJoin(signalOutcomes, eq(signalOutcomes.signalId, signals.id))
      .where(sql`${signals.status} <> 'rejected'`)
      .orderBy(desc(signals.createdAt))
      .limit(premium ? limit : limit * 10);

    // Free: the first (earliest) trade signal of each UTC day, the same one emailed to them.
    const firstOfDay = new Set<string>();
    if (!premium) {
      const seen = new Set<string>();
      for (const { s } of [...rows].reverse()) {
        if (s.type !== 'signal') continue;
        const day = s.createdAt.toISOString().slice(0, 10);
        if (!seen.has(day)) {
          seen.add(day);
          firstOfDay.add(s.id);
        }
      }
    }
    const shown = rows.filter(({ s }) => premium || s.type === 'tip' || firstOfDay.has(s.id)).slice(0, limit);
    const num = (v: string | null) => (v === null ? null : Number(v));
    return c.json({
      ok: true,
      plan: premium ? 'premium' : 'free',
      signals: shown.map(({ s, o }) => {
        const a = (s.analysis ?? {}) as { riskReward?: number };
        return {
          id: s.id,
          type: s.type,
          timestamp: s.createdAt,
          pair: s.pair,
          direction: s.direction,
          entry: num(s.entry),
          stopLoss: num(s.stopLoss),
          takeProfit: num(s.takeProfit),
          riskReward: a.riskReward ?? null,
          confidence: s.confidence,
          title: s.title,
          insight: s.insight,
          status: o ? 'closed' : s.status,
          result: o?.result ?? null,
          pips: o ? num(o.pips) : null
        };
      })
    });
  });

  app.post('/me/delete', requireSession, async c => {
    const user = c.get('user');
    const { sub } = await currentPlan(user.id);
    // Stop renewals first: if Paystack can't be told, keep the account rather than go on
    // charging someone for an account they deleted.
    if (sub?.status === 'active' && sub.paystackSubscriptionCode) {
      if (!sub.paystackEmailToken) return c.json({ ok: false, error: 'cancel_unavailable' }, 409);
      try {
        await deps.paystack.disableSubscription(sub.paystackSubscriptionCode, sub.paystackEmailToken);
      } catch (err) {
        log('error', 'paystack disable on delete failed', { userId: user.id, err });
        return c.json({ ok: false, error: 'payment_provider_error' }, 502);
      }
    }
    const now = deps.now();
    await db.transaction(async tx => {
      if (sub) {
        await tx.update(subscriptions).set({ status: 'cancelled', updatedAt: now }).where(eq(subscriptions.id, sub.id));
      }
      // Personal data removed; the row stays for payment records. The email is freed so the
      // person can sign up again.
      await tx
        .update(users)
        .set({
          email: `deleted+${user.id}@deleted.invalid`,
          name: '',
          phone: null,
          status: 'deleted',
          signalEmails: false,
          signalSms: false,
          deletedAt: now,
          updatedAt: now
        })
        .where(eq(users.id, user.id));
      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, user.id), sql`${sessions.revokedAt} is null`));
      await tx.insert(auditLog).values({ action: 'account_deleted', actorUserId: user.id, details: {} });
    });
    return c.json({ ok: true });
  });

  app.post('/enterprise/inquiry', async c => {
    const parsed = enquirySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
    const f = parsed.data;
    if (!deps.enquiryTo) return c.json({ ok: false, error: 'unavailable' }, 503);
    const perEmail = await deps.limiter.hit(`enquiry:${f.email}`, 1, 600);
    const overall = await deps.limiter.hit('enquiry:all', 20, 3600);
    if (!perEmail.allowed || !overall.allowed) return c.json({ ok: true, duplicate: true });
    try {
      await deps.mailer.send({
        to: deps.enquiryTo,
        replyTo: f.email,
        subject: `Auralis AI enterprise enquiry: ${f.company.replace(/[\r\n]+/g, ' ')}`.slice(0, 150),
        text: [
          'New enterprise enquiry',
          '',
          `Name: ${f.name}`,
          `Email: ${f.email}`,
          `Company: ${f.company}`,
          `Phone: ${f.phone}`,
          `Type: ${f.type}`,
          `Users: ${f.users}`,
          '',
          f.message
        ].join('\n')
      });
    } catch (err) {
      log('error', 'enquiry email failed', { err });
      return c.json({ ok: false, error: 'email_failed' }, 502);
    }
    await db.insert(auditLog).values({ action: 'enterprise_inquiry', details: { company: f.company, type: f.type } });
    return c.json({ ok: true });
  });

  return app;
}

/**
 * P5-04 admin overview and member search. Every route needs a full admin session (requireAdmin)
 * and lists the roles allowed; Owner is always allowed.
 *
 *  GET /admin/overview       all roles: members, revenue, signals, the jobs, problems, recent admin activity
 *  GET /admin/members?q=...  Owner, Support, Finance, Viewer: search by email, name or phone
 */
import { and, desc, eq, gte, ilike, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { admins, auditLog, payments, signalOutcomes, signals, subscriptions, users, webhookEvents } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { getGenerator } from '../signals/generator.js';
import type { adminAuth, AdminEnv } from './auth.js';

type Guards = ReturnType<typeof adminAuth>;

const startOfUtcDay = (t: Date) => new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
const startOfUtcMonth = (t: Date) => new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1));

export function adminRoutes(deps: Deps, g: Guards) {
  const { db } = deps;
  const app = new Hono<AdminEnv>();

  const premiumNow = (now: Date) =>
    and(eq(subscriptions.plan, 'premium'), sql`${subscriptions.status} in ('active', 'cancelled')`, gte(subscriptions.expiresAt, now));

  app.get('/admin/overview', g.requireAdmin, g.allow('support', 'analyst', 'finance', 'viewer'), async c => {
    const now = deps.now();
    const day = 864e5;
    const role = c.get('admin').role;
    const seesMoney = ['owner', 'finance', 'viewer'].includes(role);

    const count = async (q: Promise<Array<{ n: number }>>) => (await q)[0]?.n ?? 0;
    const n = sql<number>`count(*)::int`;

    const [members, premium, new7, open, today, rejectedToday] = await Promise.all([
      count(db.select({ n }).from(users).where(eq(users.status, 'active'))),
      count(db.select({ n }).from(subscriptions).innerJoin(users, eq(users.id, subscriptions.userId)).where(and(premiumNow(now), eq(users.status, 'active')))),
      count(db.select({ n }).from(users).where(and(eq(users.status, 'active'), gte(users.createdAt, new Date(now.getTime() - 7 * day))))),
      count(
        db
          .select({ n })
          .from(signals)
          .leftJoin(signalOutcomes, eq(signalOutcomes.signalId, signals.id))
          .where(and(eq(signals.type, 'signal'), eq(signals.status, 'live'), isNull(signalOutcomes.signalId)))
      ),
      count(db.select({ n }).from(signals).where(and(eq(signals.type, 'signal'), gte(signals.createdAt, startOfUtcDay(now)), sql`${signals.status} <> 'rejected'`))),
      count(db.select({ n }).from(auditLog).where(and(eq(auditLog.action, 'signal_job'), gte(auditLog.createdAt, startOfUtcDay(now)), sql`${auditLog.details}->>'outcome' <> 'published'`)))
    ]);

    const results = await db
      .select({ result: signalOutcomes.result, n, pips: sql<number>`coalesce(sum(${signalOutcomes.pips}), 0)::float` })
      .from(signalOutcomes)
      .where(gte(signalOutcomes.closedAt, new Date(now.getTime() - 30 * day)))
      .groupBy(signalOutcomes.result);

    let money: Record<string, unknown> | null = null;
    if (seesMoney) {
      const sum = (from: Date) =>
        db
          .select({ minor: sql<number>`coalesce(sum(${payments.amountMinor}), 0)::int`, n })
          .from(payments)
          .where(and(eq(payments.status, 'success'), eq(payments.currency, 'GHS'), gte(payments.paidAt, from)));
      const [[month], [last30], byDay] = await Promise.all([
        sum(startOfUtcMonth(now)),
        sum(new Date(now.getTime() - 30 * day)),
        db
          .select({ day: sql<string>`to_char(date_trunc('day', ${payments.paidAt} at time zone 'UTC'), 'YYYY-MM-DD')`, minor: sql<number>`sum(${payments.amountMinor})::int` })
          .from(payments)
          .where(and(eq(payments.status, 'success'), eq(payments.currency, 'GHS'), gte(payments.paidAt, new Date(now.getTime() - 30 * day))))
          .groupBy(sql`1`)
          .orderBy(sql`1`)
      ]);
      money = {
        monthGhs: (month?.minor ?? 0) / 100,
        monthPayments: month?.n ?? 0,
        last30Ghs: (last30?.minor ?? 0) / 100,
        byDay: byDay.map(d => ({ day: d.day, ghs: d.minor / 100 }))
      };
    }

    const lastRun = async (action: string) =>
      (
        await db
          .select({ at: auditLog.createdAt, details: auditLog.details })
          .from(auditLog)
          .where(eq(auditLog.action, action))
          .orderBy(desc(auditLog.createdAt))
          .limit(1)
      )[0] ?? null;
    const [signalJob, outcomeTracker] = await Promise.all([lastRun('signal_job'), lastRun('outcome_tracker')]);

    const [failedRenewals, webhookErrors] = await Promise.all([
      count(db.select({ n }).from(auditLog).where(and(eq(auditLog.action, 'renewal_failed'), gte(auditLog.createdAt, new Date(now.getTime() - 7 * day))))),
      count(db.select({ n }).from(webhookEvents).where(and(isNotNull(webhookEvents.error), gte(webhookEvents.receivedAt, new Date(now.getTime() - day)))))
    ]);

    const activity =
      role === 'owner'
        ? await db
            .select({ at: auditLog.createdAt, action: auditLog.action, details: auditLog.details, email: users.email })
            .from(auditLog)
            .innerJoin(admins, eq(admins.id, auditLog.actorAdminId))
            .innerJoin(users, eq(users.id, admins.userId))
            .orderBy(desc(auditLog.createdAt))
            .limit(10)
        : [];

    return c.json({
      ok: true,
      members: { total: members, premium, free: Math.max(0, members - premium), new7d: new7 },
      signals: {
        today,
        open,
        checksWithoutSignalToday: rejectedToday,
        last30d: Object.fromEntries(results.map(r => [r.result, { count: r.n, pips: Math.round(r.pips * 10) / 10 }]))
      },
      money,
      jobs: { signalJob, outcomeTracker },
      problems: { failedRenewals7d: failedRenewals, webhookErrors24h: webhookErrors },
      generator: (await getGenerator(deps.db)).generator,
      activity
    });
  });

  /**
   * GET /admin/members?q=&plan=all|premium|free|suspended&offset=0
   * With no search: every member, newest first. 50 a page, with the total for the filter.
   */
  app.get('/admin/members', g.requireAdmin, g.allow('support', 'finance', 'viewer'), async c => {
    const q = (c.req.query('q') ?? '').trim().slice(0, 100);
    const plan = c.req.query('plan') ?? 'all';
    const offset = Math.max(0, Math.min(100_000, Number.parseInt(c.req.query('offset') ?? '', 10) || 0));
    const PAGE = 50;
    const now = deps.now();
    const like = `%${q.replace(/[%_\\]/g, m => `\\${m}`)}%`;
    const digits = q.replace(/\D/g, '');
    const premiumNow = sql`(${subscriptions.plan} = 'premium' and ${subscriptions.expiresAt} > ${now})`;
    const where = and(
      sql`${users.status} <> 'deleted'`,
      q ? or(ilike(users.email, like), ilike(users.name, like), digits.length >= 4 ? ilike(users.phone, `%${digits.slice(-9)}%`) : undefined) : undefined,
      plan === 'premium'
        ? and(premiumNow, eq(users.status, 'active'))
        : plan === 'free'
          ? and(sql`not coalesce(${premiumNow}, false)`, eq(users.status, 'active'))
          : plan === 'suspended'
            ? eq(users.status, 'suspended')
            : undefined
    );
    const current = and(eq(subscriptions.userId, users.id), sql`${subscriptions.status} in ('active', 'cancelled')`);
    const [rows, [count]] = await Promise.all([
      db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          phone: users.phone,
          status: users.status,
          createdAt: users.createdAt,
          plan: subscriptions.plan,
          expiresAt: subscriptions.expiresAt
        })
        .from(users)
        .leftJoin(subscriptions, current)
        .where(where)
        .orderBy(desc(users.createdAt))
        .limit(PAGE)
        .offset(offset),
      db.select({ n: sql<number>`count(*)::int` }).from(users).leftJoin(subscriptions, current).where(where)
    ]);
    return c.json({
      ok: true,
      total: count?.n ?? 0,
      offset,
      pageSize: PAGE,
      members: rows.map(r => ({ ...r, premium: r.plan === 'premium' && r.expiresAt !== null && r.expiresAt > now }))
    });
  });

  return app;
}

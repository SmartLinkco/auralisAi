/**
 * P5-05 members and plans. Owner is always allowed; the other roles are listed per route.
 *
 *  GET   /admin/members/:id                 profile, plan, logins, deliveries, history
 *                                            (payments only for Owner, Finance, Viewer)
 *  PATCH /admin/members/:id                 Support: name, phone, email/SMS preferences
 *  POST  /admin/members/:id/resend-code     Support: emails a fresh login code
 *  POST  /admin/members/:id/premium         Support up to 7 days; longer is Owner only with a
 *                                            fresh authenticator code. Always with a reason.
 *  POST  /admin/members/:id/suspend|restore Support, with a reason; suspending logs them out
 *  POST  /admin/members/:id/delete          Owner, fresh authenticator code, reason
 */
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { deleteAccount } from '../account/delete.js';
import { CODE_MINUTES, emailCodes } from '../auth/codes.js';
import { readJson } from '../auth/routes.js';
import { auditLog, payments, sessions, signalDeliveries, subscriptions, users } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { loginCodeEmail } from '../emails/templates.js';
import { normalizePhone } from '../services/sms.js';
import type { adminAuth, AdminEnv } from './auth.js';

type Guards = ReturnType<typeof adminAuth>;

export const SUPPORT_MAX_DAYS = 7;
const MAX_GRANT_DAYS = 3660;

const reason = z.string().trim().min(5, 'Give a reason of at least 5 characters').max(300);
const uuid = z.uuid();

export function memberRoutes(deps: Deps, g: Guards) {
  const { db } = deps;
  const app = new Hono<AdminEnv>();
  const codes = emailCodes(deps);

  const idOf = (c: Context<AdminEnv>) => {
    const p = uuid.safeParse(c.req.param('id'));
    return p.success ? p.data : null;
  };

  const loadUser = async (id: string) =>
    (await db.select().from(users).where(eq(users.id, id)).limit(1))[0] ?? null;

  const currentSub = async (userId: string) =>
    (
      await db
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.userId, userId), sql`${subscriptions.status} in ('active', 'cancelled')`))
        .limit(1)
    )[0] ?? null;

  const notFound = (c: Context) => c.json({ ok: false, error: 'not_found' }, 404);

  app.get('/admin/members/:id', g.requireAdmin, g.allow('support', 'finance', 'viewer'), async c => {
    const id = idOf(c);
    if (!id) return notFound(c);
    const u = await loadUser(id);
    if (!u || u.status === 'deleted') return notFound(c);
    const now = deps.now();
    const role = c.get('admin').role;
    const sub = await currentSub(id);

    const [logins, deliveries, history] = await Promise.all([
      db
        .select({ at: sessions.createdAt, ip: sessions.ip, userAgent: sessions.userAgent })
        .from(sessions)
        .where(eq(sessions.userId, id))
        .orderBy(desc(sessions.createdAt))
        .limit(5),
      db
        .select({ channel: signalDeliveries.channel, n: sql<number>`count(*)::int`, last: sql<string>`max(${signalDeliveries.sentAt})` })
        .from(signalDeliveries)
        .where(and(eq(signalDeliveries.userId, id), sql`${signalDeliveries.sentAt} > ${new Date(now.getTime() - 30 * 864e5)}`))
        .groupBy(signalDeliveries.channel),
      db
        .select({ at: auditLog.createdAt, action: auditLog.action, details: auditLog.details, byAdmin: sql<boolean>`${auditLog.actorAdminId} is not null` })
        .from(auditLog)
        .where(
          or(
            and(eq(auditLog.actorUserId, id), isNull(auditLog.actorAdminId), sql`${auditLog.action} <> 'login'`),
            sql`${auditLog.details}->>'userId' = ${id}`
          )
        )
        .orderBy(desc(auditLog.createdAt))
        .limit(20)
    ]);

    const money =
      role === 'support'
        ? null
        : await db
            .select({
              reference: payments.reference,
              amountMinor: payments.amountMinor,
              currency: payments.currency,
              status: payments.status,
              paidAt: payments.paidAt
            })
            .from(payments)
            .where(eq(payments.userId, id))
            .orderBy(desc(payments.createdAt))
            .limit(20);

    return c.json({
      ok: true,
      member: {
        id: u.id,
        email: u.email,
        name: u.name,
        phone: u.phone,
        status: u.status,
        signalEmails: u.signalEmails,
        signalSms: u.signalSms,
        createdAt: u.createdAt
      },
      plan: {
        premium: sub?.plan === 'premium' && sub.expiresAt !== null && sub.expiresAt > now,
        plan: sub?.plan ?? 'free',
        billing: sub?.billing ?? null,
        status: sub?.status ?? null,
        expiresAt: sub?.expiresAt ?? null,
        renews: Boolean(sub?.status === 'active' && sub.paystackSubscriptionCode)
      },
      logins,
      deliveries30d: deliveries,
      payments: money,
      history
    });
  });

  const editSchema = z
    .object({
      name: z.string().trim().min(1).max(80).optional(),
      phone: z.string().trim().max(30).nullable().optional(),
      signalEmails: z.boolean().optional(),
      signalSms: z.boolean().optional()
    })
    .strict();

  app.patch('/admin/members/:id', g.requireAdmin, g.allow('support'), async c => {
    const id = idOf(c);
    if (!id) return notFound(c);
    const input = await readJson(c, editSchema);
    if (!input || !Object.keys(input).length) return c.json({ ok: false, error: 'invalid_input' }, 400);
    const u = await loadUser(id);
    if (!u || u.status === 'deleted') return notFound(c);
    const set: Partial<typeof users.$inferInsert> = { updatedAt: deps.now() };
    if (input.name !== undefined) set.name = input.name;
    if (input.signalEmails !== undefined) set.signalEmails = input.signalEmails;
    if (input.signalSms !== undefined) set.signalSms = input.signalSms;
    if (input.phone !== undefined) {
      if (input.phone === null || input.phone === '') set.phone = null;
      else {
        const p = normalizePhone(input.phone);
        if (!p) return c.json({ ok: false, error: 'invalid_phone' }, 400);
        set.phone = p;
      }
    }
    await db.update(users).set(set).where(eq(users.id, id));
    const before = Object.fromEntries(Object.keys(input).map(k => [k, u[k as keyof typeof u]]));
    const { updatedAt: _u, ...after } = set;
    await g.audit(c, 'member_edited', { userId: id, before, after });
    return c.json({ ok: true });
  });

  app.post('/admin/members/:id/resend-code', g.requireAdmin, g.allow('support'), async c => {
    const id = idOf(c);
    if (!id) return notFound(c);
    const u = await loadUser(id);
    if (!u || u.status !== 'active') return c.json({ ok: false, error: 'not_active' }, 409);
    const r = await deps.limiter.hit(`admin-resend:${id}`, 3, 3600);
    if (!r.allowed) return c.json({ ok: false, error: 'rate_limited', retryAfter: r.retryAfter }, 429);
    const outcome = await codes.issue(u.id, 'login', code => loginCodeEmail(u.email, code, CODE_MINUTES));
    if (outcome === 'cooldown') return c.json({ ok: false, error: 'cooldown' }, 429);
    if (outcome === 'email_failed') return c.json({ ok: false, error: 'email_failed' }, 502);
    await g.audit(c, 'login_code_resent', { userId: id });
    return c.json({ ok: true });
  });

  const grantSchema = z.object({ days: z.number().int().min(1).max(MAX_GRANT_DAYS), reason });

  app.post('/admin/members/:id/premium', g.requireAdmin, g.allow('support'), async c => {
    const id = idOf(c);
    if (!id) return notFound(c);
    const parsed = grantSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_input', message: parsed.error.issues[0]?.message }, 400);
    const { days, reason: why } = parsed.data;
    const a = c.get('admin');
    if (days > SUPPORT_MAX_DAYS) {
      if (a.role !== 'owner') return c.json({ ok: false, error: 'grant_limit', limit: SUPPORT_MAX_DAYS }, 403);
      const fresh = a.stepUpAt && deps.now().getTime() - a.stepUpAt.getTime() < 5 * 60_000;
      if (!fresh) return c.json({ ok: false, error: 'step_up_required' }, 403);
    }
    const u = await loadUser(id);
    if (!u || u.status === 'deleted') return notFound(c);

    const now = deps.now();
    const ms = days * 864e5;
    const billing = days > 31 ? 'annual' : 'monthly';
    const result = await db.transaction(async tx => {
      const [cur] = await tx
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.userId, id), sql`${subscriptions.status} in ('active', 'cancelled')`))
        .for('update')
        .limit(1);
      const before = cur ? { plan: cur.plan, expiresAt: cur.expiresAt } : null;
      let expiresAt: Date;
      if (cur?.plan === 'premium' && cur.expiresAt && cur.expiresAt > now) {
        // added on top of the time left; a card subscription keeps renewing as before
        expiresAt = new Date(cur.expiresAt.getTime() + ms);
        await tx.update(subscriptions).set({ expiresAt, updatedAt: now }).where(eq(subscriptions.id, cur.id));
      } else {
        if (cur) await tx.update(subscriptions).set({ status: 'expired', updatedAt: now }).where(eq(subscriptions.id, cur.id));
        expiresAt = new Date(now.getTime() + ms);
        await tx.insert(subscriptions).values({ userId: id, plan: 'premium', billing, status: 'active', startedAt: now, expiresAt });
      }
      await tx.insert(auditLog).values({
        actorAdminId: a.adminId,
        action: 'admin.premium_granted',
        details: { userId: id, days, reason: why, before, after: { plan: 'premium', expiresAt: expiresAt.toISOString() } }
      });
      return expiresAt;
    });
    return c.json({ ok: true, expiresAt: result });
  });

  for (const [path, to] of [
    ['suspend', 'suspended'],
    ['restore', 'active']
  ] as const) {
    app.post(`/admin/members/:id/${path}`, g.requireAdmin, g.allow('support'), async c => {
      const id = idOf(c);
      if (!id) return notFound(c);
      const parsed = z.object({ reason }).safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ ok: false, error: 'invalid_input', message: parsed.error.issues[0]?.message }, 400);
      const u = await loadUser(id);
      if (!u || u.status === 'deleted') return notFound(c);
      if (u.status === to) return c.json({ ok: false, error: `already_${to}` }, 409);
      const now = deps.now();
      await db.update(users).set({ status: to, updatedAt: now }).where(eq(users.id, id));
      if (to === 'suspended') {
        await db.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
      }
      await g.audit(c, to === 'suspended' ? 'member_suspended' : 'member_restored', { userId: id, reason: parsed.data.reason });
      return c.json({ ok: true });
    });
  }

  app.post('/admin/members/:id/delete', g.requireAdmin, g.allow(), g.requireStepUp, async c => {
    const id = idOf(c);
    if (!id) return notFound(c);
    const parsed = z.object({ reason }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_input', message: parsed.error.issues[0]?.message }, 400);
    const outcome = await deleteAccount(deps, id, { adminId: c.get('admin').adminId, reason: parsed.data.reason });
    if (outcome === 'not_found') return notFound(c);
    if (outcome === 'cancel_unavailable') return c.json({ ok: false, error: 'cancel_unavailable' }, 409);
    if (outcome === 'payment_provider_error') return c.json({ ok: false, error: 'payment_provider_error' }, 502);
    return c.json({ ok: true });
  });

  return app;
}

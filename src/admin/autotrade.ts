/**
 * Auto-trading, from the admin.
 *
 *  GET  /admin/autotrade                    Owner, Support, Analyst, Viewer: the pause switch,
 *                                           connected accounts, recent executions, 7-day counts
 *  POST /admin/autotrade/pause              Owner, Analyst, with a reason: no EA gets new signals
 *  POST /admin/autotrade/resume             Owner, Analyst, step-up and a reason
 *  POST /admin/autotrade/accounts/:id/off   Owner, Support, Analyst, with a reason: switch one
 *                                           member's account off (the member can switch it back on)
 */
import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { accountView, autotradePause } from '../autotrade/routes.js';
import { signals, tradeExecutions, tradingAccounts, users } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { setSetting } from '../lib/settings.js';
import type { adminAuth, AdminEnv } from './auth.js';

type Guards = ReturnType<typeof adminAuth>;
const reasonBody = z.object({ reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(300) });

export function adminAutotradeRoutes(deps: Deps, g: Guards) {
  const { db } = deps;
  const app = new Hono<AdminEnv>();

  app.get('/admin/autotrade', g.requireAdmin, g.allow('support', 'analyst', 'viewer'), async c => {
    const now = deps.now();
    const week = new Date(now.getTime() - 7 * 864e5);
    const [pause, accounts, recent, counts] = await Promise.all([
      autotradePause(db),
      db
        .select({ a: tradingAccounts, email: users.email, name: users.name })
        .from(tradingAccounts)
        .innerJoin(users, eq(users.id, tradingAccounts.userId))
        .where(isNull(tradingAccounts.revokedAt))
        .orderBy(desc(tradingAccounts.lastSeenAt))
        .limit(300),
      db
        .select({ e: tradeExecutions, label: tradingAccounts.label, email: users.email, pair: signals.pair, direction: signals.direction })
        .from(tradeExecutions)
        .innerJoin(tradingAccounts, eq(tradingAccounts.id, tradeExecutions.accountId))
        .innerJoin(users, eq(users.id, tradingAccounts.userId))
        .innerJoin(signals, eq(signals.id, tradeExecutions.signalId))
        .orderBy(desc(tradeExecutions.createdAt))
        .limit(100),
      db
        .select({ status: tradeExecutions.status, n: sql<number>`count(*)::int` })
        .from(tradeExecutions)
        .where(gte(tradeExecutions.createdAt, week))
        .groupBy(tradeExecutions.status)
    ]);
    const views = accounts.map(x => ({ ...accountView(x.a, now), email: x.email, name: x.name, consentAt: x.a.consentAt }));
    return c.json({
      ok: true,
      pause,
      totals: {
        connected: views.length,
        on: views.filter(v => v.enabled).length,
        online: views.filter(v => v.online).length,
        real: views.filter(v => v.accountType === 'real').length
      },
      week: Object.fromEntries(counts.map(x => [x.status, x.n])),
      accounts: views,
      executions: recent.map(({ e, label, email, pair, direction }) => ({
        id: e.id,
        at: e.createdAt,
        updatedAt: e.updatedAt,
        account: label,
        email,
        pair,
        direction,
        status: e.status,
        reason: e.reason,
        lots: e.lots === null ? null : Number(e.lots),
        profit: e.profit === null ? null : Number(e.profit)
      }))
    });
  });

  const setPause = (paused: boolean) => async (c: Context<AdminEnv>) => {
    const parsed = reasonBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_input', message: parsed.error.issues[0]?.message }, 400);
    const current = await autotradePause(db);
    if (current.paused === paused) return c.json({ ok: false, error: paused ? 'autotrade_already_paused' : 'autotrade_already_running' }, 409);
    const a = c.get('admin');
    const now = deps.now();
    await setSetting(db, 'autotrade_paused', paused ? { paused, reason: parsed.data.reason, at: now.toISOString(), by: a.email } : { paused, resumedAt: now.toISOString() }, a.adminId, now);
    await g.audit(c, paused ? 'autotrade_paused' : 'autotrade_resumed', { reason: parsed.data.reason });
    return c.json({ ok: true });
  };
  app.post('/admin/autotrade/pause', g.requireAdmin, g.allow('analyst'), setPause(true));
  app.post('/admin/autotrade/resume', g.requireAdmin, g.allow('analyst'), g.requireStepUp, setPause(false));

  app.post('/admin/autotrade/accounts/:id/off', g.requireAdmin, g.allow('support', 'analyst'), async c => {
    const id = z.string().uuid().safeParse(c.req.param('id'));
    const parsed = reasonBody.safeParse(await c.req.json().catch(() => null));
    if (!id.success) return c.json({ ok: false, error: 'not_found' }, 404);
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_input', message: parsed.error.issues[0]?.message }, 400);
    const [a] = await db
      .update(tradingAccounts)
      .set({ enabled: false, updatedAt: deps.now() })
      .where(and(eq(tradingAccounts.id, id.data), isNull(tradingAccounts.revokedAt)))
      .returning({ id: tradingAccounts.id, userId: tradingAccounts.userId });
    if (!a) return c.json({ ok: false, error: 'not_found' }, 404);
    await g.audit(c, 'autotrade_account_off', { accountId: a.id, userId: a.userId, reason: parsed.data.reason });
    return c.json({ ok: true });
  });

  return app;
}

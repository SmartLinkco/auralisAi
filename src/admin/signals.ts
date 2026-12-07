/**
 * P5-06 signals control. Owner is always allowed.
 *
 *  GET  /admin/signals                Analyst, Viewer: schedule state, recent runs (with the
 *                                      reasons setups were rejected) and recent signals
 *  POST /admin/signals/run            Analyst, fresh authenticator code: runs the signal job now,
 *                                      through the same checks as the hourly run. Refused while
 *                                      the market is closed; the job's own lock refuses a run
 *                                      while another is in progress.
 *  POST /admin/signals/pause|resume   Analyst, with a reason: the hourly run skips while paused
 *  POST /admin/signals/:id/cancel     Analyst, with a reason: closes an open signal as cancelled
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { auditLog, signalOutcomes, signals } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { setSetting, signalsPause } from '../lib/settings.js';
import { runSignalJob } from '../signals/job.js';
import { isForexClosed } from '../signals/marketData.js';
import type { adminAuth, AdminEnv } from './auth.js';

type Guards = ReturnType<typeof adminAuth>;
const reason = z.string().trim().min(5, 'Give a reason of at least 5 characters').max(300);
const num = (v: string | null) => (v === null ? null : Number(v));

export function adminSignalRoutes(deps: Deps, g: Guards) {
  const { db } = deps;
  const app = new Hono<AdminEnv>();

  app.get('/admin/signals', g.requireAdmin, g.allow('analyst', 'viewer'), async c => {
    const [pause, runs, recent] = await Promise.all([
      signalsPause(db),
      db
        .select({ at: auditLog.createdAt, details: auditLog.details })
        .from(auditLog)
        .where(eq(auditLog.action, 'signal_job'))
        .orderBy(desc(auditLog.createdAt))
        .limit(48),
      db
        .select({ s: signals, o: signalOutcomes })
        .from(signals)
        .leftJoin(signalOutcomes, eq(signalOutcomes.signalId, signals.id))
        .where(and(eq(signals.type, 'signal'), sql`${signals.status} <> 'rejected'`))
        .orderBy(desc(signals.createdAt))
        .limit(30)
    ]);
    const manualRuns = await db
      .select({ at: auditLog.createdAt, details: auditLog.details })
      .from(auditLog)
      .where(eq(auditLog.action, 'admin.signal_run_now'))
      .orderBy(desc(auditLog.createdAt))
      .limit(20);
    return c.json({
      ok: true,
      schedule: { ...pause, marketOpen: !isForexClosed(deps.now()), configured: Boolean(deps.marketData && deps.ai) },
      runs,
      manualRuns,
      signals: recent.map(({ s, o }) => ({
        id: s.id,
        createdAt: s.createdAt,
        pair: s.pair,
        direction: s.direction,
        entry: num(s.entry),
        stopLoss: num(s.stopLoss),
        takeProfit: num(s.takeProfit),
        confidence: s.confidence,
        generator: s.generator,
        status: s.status,
        result: o?.result ?? null,
        pips: o ? num(o.pips) : null,
        closedAt: o?.closedAt ?? null
      }))
    });
  });

  app.post('/admin/signals/run', g.requireAdmin, g.allow('analyst'), g.requireStepUp, async c => {
    if (!deps.marketData || !deps.ai) return c.json({ ok: false, error: 'not_configured' }, 503);
    if (isForexClosed(deps.now())) return c.json({ ok: false, error: 'market_closed' }, 409);
    // one manual run per 10 minutes across the team, on top of the job's own lock
    const r = await deps.limiter.hit('admin-signal-run', 1, 600);
    if (!r.allowed) return c.json({ ok: false, error: 'rate_limited', retryAfter: r.retryAfter }, 429);
    const result = await runSignalJob(deps);
    const summary: Record<string, unknown> = { outcome: result.outcome };
    if ('pair' in result) summary.pair = result.pair;
    if ('reason' in result && result.reason) summary.reason = result.reason;
    if (result.outcome === 'published') summary.signalId = result.signalId;
    await g.audit(c, 'signal_run_now', summary);
    return c.json({ ok: true, result: summary });
  });

  for (const [path, paused] of [
    ['pause', true],
    ['resume', false]
  ] as const) {
    app.post(`/admin/signals/${path}`, g.requireAdmin, g.allow('analyst'), async c => {
      const parsed = z.object({ reason }).safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ ok: false, error: 'invalid_input', message: parsed.error.issues[0]?.message }, 400);
      const current = await signalsPause(db);
      if (current.paused === paused) return c.json({ ok: false, error: paused ? 'already_paused' : 'already_running' }, 409);
      const a = c.get('admin');
      const now = deps.now();
      await setSetting(db, 'signals_paused', paused ? { paused, reason: parsed.data.reason, at: now.toISOString(), by: a.email } : { paused }, a.adminId, now);
      await g.audit(c, paused ? 'signals_paused' : 'signals_resumed', { reason: parsed.data.reason });
      return c.json({ ok: true });
    });
  }

  app.post('/admin/signals/:id/cancel', g.requireAdmin, g.allow('analyst'), async c => {
    const id = z.uuid().safeParse(c.req.param('id'));
    if (!id.success) return c.json({ ok: false, error: 'not_found' }, 404);
    const parsed = z.object({ reason }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_input', message: parsed.error.issues[0]?.message }, 400);
    const now = deps.now();
    const done = await db.transaction(async tx => {
      const [open] = await tx
        .select({ id: signals.id })
        .from(signals)
        .leftJoin(signalOutcomes, eq(signalOutcomes.signalId, signals.id))
        .where(and(eq(signals.id, id.data), eq(signals.type, 'signal'), eq(signals.status, 'live'), isNull(signalOutcomes.signalId)))
        .limit(1);
      if (!open) return false;
      const [row] = await tx
        .insert(signalOutcomes)
        .values({ signalId: open.id, result: 'cancelled', closedAt: now })
        .onConflictDoNothing()
        .returning({ id: signalOutcomes.signalId });
      if (!row) return false;
      await tx.update(signals).set({ status: 'closed' }).where(eq(signals.id, open.id));
      return true;
    });
    if (!done) return c.json({ ok: false, error: 'not_open', message: 'Only open signals can be cancelled.' }, 409);
    await g.audit(c, 'signal_cancelled', { signalId: id.data, reason: parsed.data.reason });
    return c.json({ ok: true });
  });

  return app;
}

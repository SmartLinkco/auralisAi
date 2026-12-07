/**
 * Grok Bot research (shadow): what the admin shows. Owner, Signals analyst, Viewer.
 *
 *  GET /admin/grok   whether each part is set up, recent routine starts, the latest reports with
 *                    their per-pair analysis, and the shadow trades with their results
 *  POST /admin/grok/run   Owner, Signals analyst: start a research run now (shadow, like the
 *                    schedule). If gold's price is stale it fetches gold first and answers
 *                    {step:'gold', waitSeconds}: call again after that with {goldDone:true}, because the free price
 *                    plan allows 8 symbols a minute and the forex snapshot uses all 8.
 */
import { desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { auditLog, grokReports, shadowSignals } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { liveJobMinute, refreshGold, triggerGrokBot } from '../integrations/grok.js';
import { getSetting } from '../lib/settings.js';
import { getGenerator } from '../signals/generator.js';
import { isForexClosed } from '../signals/marketData.js';
import type { adminAuth, AdminEnv } from './auth.js';

type Guards = ReturnType<typeof adminAuth>;

export function adminGrokRoutes(deps: Deps, g: Guards) {
  const { db } = deps;
  const app = new Hono<AdminEnv>();

  app.get('/admin/grok', g.requireAdmin, g.allow('analyst', 'viewer'), async c => {
    const [triggers, reports, trades] = await Promise.all([
      db
        .select({ at: auditLog.createdAt, details: auditLog.details })
        .from(auditLog)
        .where(eq(auditLog.action, 'grok_trigger'))
        .orderBy(desc(auditLog.createdAt))
        .limit(12),
      db.select().from(grokReports).orderBy(desc(grokReports.createdAt)).limit(10),
      db.select().from(shadowSignals).orderBy(desc(shadowSignals.createdAt)).limit(60)
    ]);
    const counts = await db
      .select({ status: shadowSignals.status, result: shadowSignals.result })
      .from(shadowSignals)
      .where(inArray(shadowSignals.status, ['open', 'closed', 'rejected']));
    return c.json({
      ok: true,
      live: (await getGenerator(db)).generator === 'grok',
      setup: {
        webhook: Boolean(deps.grok?.webhookUrl && deps.grok?.webhookKey),
        connector: Boolean(deps.grok?.connectorToken),
        schedule: Boolean(deps.cronSecret),
        endpoint: `${deps.appUrl ?? ''}/api/v2/integrations/grok/mcp`
      },
      totals: {
        open: counts.filter(x => x.status === 'open').length,
        closed: counts.filter(x => x.status === 'closed').length,
        rejected: counts.filter(x => x.status === 'rejected').length
      },
      triggers,
      reports,
      trades: trades.map(t => ({
        ...t,
        entry: Number(t.entry),
        stopLoss: Number(t.stopLoss),
        takeProfit: Number(t.takeProfit),
        exitPrice: t.exitPrice === null ? null : Number(t.exitPrice),
        pips: t.pips === null ? null : Number(t.pips)
      }))
    });
  });

  app.post('/admin/grok/run', g.requireAdmin, g.allow('analyst'), async c => {
    const now = deps.now();
    const grok = deps.grok ?? {};
    if (!grok.webhookUrl || !grok.webhookKey || !grok.connectorToken || !deps.marketData) {
      return c.json({ ok: false, error: 'not_configured', message: 'Grok research is not fully set up: see the Setup list.' }, 400);
    }
    if (isForexClosed(now)) {
      return c.json({ ok: false, error: 'market_closed', message: 'The market is closed (Friday 21:00 to Sunday 22:00 UTC), so a run would be skipped.' }, 409);
    }
    // keep clear of the minutes other jobs use the price feed (:05, :35, and :17/:20 scheduled runs)
    const m = now.getUTCMinutes();
    if (liveJobMinute(now) || (m >= 15 && m <= 22)) {
      const next = [8, 23, 38].find(x => x > m) ?? 68;
      return c.json({ ok: false, error: 'grok_busy', waitSeconds: (next - m) * 60 - now.getUTCSeconds() }, 409);
    }
    const gold = await getSetting<{ at: string } | null>(db, 'grok_gold', null);
    const body = (await c.req.json().catch(() => ({}))) as { goldDone?: unknown };
    if (body.goldDone !== true && (!gold || now.getTime() - new Date(gold.at).getTime() > 80 * 60_000)) {
      const r = await refreshGold(deps);
      await g.audit(c, 'grok_run', { step: 'gold', ...r });
      // the next request must land in the next minute
      return c.json({ ok: true, step: 'gold', gold: r.outcome, waitSeconds: 61 - now.getUTCSeconds() });
    }
    const limit = await deps.limiter.hit('grok-admin-run', 6, 3600);
    if (!limit.allowed) return c.json({ ok: false, error: 'rate_limited' }, 429);
    const r = await triggerGrokBot(deps);
    await g.audit(c, 'grok_run', { step: 'start', ...r });
    return c.json({ ok: true, step: 'start', result: r });
  });

  return app;
}

/**
 * Grok Bot research (shadow): what the admin shows. Owner, Signals analyst, Viewer.
 *
 *  GET /admin/grok   whether each part is set up, recent routine starts, the latest reports with
 *                    their per-pair analysis, and the shadow trades with their results
 */
import { desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { auditLog, grokReports, shadowSignals } from '../db/schema.js';
import type { Deps } from '../deps.js';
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

  return app;
}

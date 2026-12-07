/**
 * P5-08 strategy settings and P5-09 private track record. Owner is always allowed.
 *
 *  GET /admin/strategy            Analyst, Viewer: settings in force, defaults, hard limits, history
 *  PUT /admin/strategy            Analyst: new settings within the limits, a reason and a fresh
 *                                 authenticator code; takes effect on the next run
 *  GET /admin/track-record        Analyst, Finance, Viewer: results by month, pair and source
 *                                 (?source=grok: the Grok Bot's shadow trades, kept apart)
 *  GET /admin/track-record.csv    the same signals, one row each
 *
 * The track record stays inside the admin (owner decision P2-10: not published).
 */
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { auditLog, shadowSignals, signalOutcomes, signals } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { setSetting } from '../lib/settings.js';
import { getGenerator, GROK_READY, grokShadowStats } from '../signals/generator.js';
import { getStrategy, STRATEGY_BOUNDS, STRATEGY_DEFAULTS, strategySchema } from '../signals/strategy.js';
import type { adminAuth, AdminEnv } from './auth.js';

type Guards = ReturnType<typeof adminAuth>;
const reason = z.string().trim().min(5, 'Give a reason of at least 5 characters').max(300);

type Result = 'tp_hit' | 'sl_hit' | 'expired' | 'cancelled' | 'not_filled';
interface Row {
  id: string;
  createdAt: Date;
  pair: string;
  direction: string;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  confidence: number | null;
  /** grok: Grok Bot shadow trades, never sent to members */
  source: 'pipeline' | 'manual' | 'grok';
  strategyVersion: number | null;
  result: Result;
  exitPrice: number | null;
  pips: number | null;
  closedAt: Date;
}

function summarise(rows: Row[]) {
  const n = (r: Result) => rows.filter(x => x.result === r).length;
  const tp = n('tp_hit'), sl = n('sl_hit');
  const counted = rows.filter(r => r.result !== 'cancelled' && r.result !== 'not_filled' && r.pips !== null);
  const pips = counted.reduce((a, r) => a + r.pips!, 0);
  return {
    signals: rows.length,
    tp,
    sl,
    expired: n('expired'),
    cancelled: n('cancelled'),
    /** entry never reached: no trade, so no pips and not in the take profit rate */
    notFilled: n('not_filled'),
    /** take profits out of signals that reached TP or SL */
    winRate: tp + sl ? Math.round((tp / (tp + sl)) * 1000) / 10 : null,
    pips: Math.round(pips * 10) / 10,
    avgPips: counted.length ? Math.round((pips / counted.length) * 10) / 10 : null,
    best: counted.length ? Math.max(...counted.map(r => r.pips!)) : null,
    worst: counted.length ? Math.min(...counted.map(r => r.pips!)) : null
  };
}

const groupBy = <K extends string>(rows: Row[], key: (r: Row) => K) => {
  const m = new Map<K, Row[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return m;
};

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
  // quote, and defuse spreadsheet formulas
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function strategyRoutes(deps: Deps, g: Guards) {
  const { db } = deps;
  const app = new Hono<AdminEnv>();

  app.get('/admin/strategy', g.requireAdmin, g.allow('analyst', 'viewer'), async c => {
    const [current, history] = await Promise.all([
      getStrategy(db),
      db
        .select({ at: auditLog.createdAt, details: auditLog.details })
        .from(auditLog)
        .where(eq(auditLog.action, 'admin.strategy_changed'))
        .orderBy(desc(auditLog.createdAt))
        .limit(20)
    ]);
    return c.json({ ok: true, strategy: current, defaults: STRATEGY_DEFAULTS, bounds: STRATEGY_BOUNDS, history });
  });

  // Which generator sends signals to members. Anyone who can see Strategy sees it; only the Owner changes it.
  app.get('/admin/strategy/generator', g.requireAdmin, g.allow('analyst', 'viewer'), async c => {
    const grok = deps.grok ?? {};
    return c.json({
      ok: true,
      ...(await getGenerator(db)),
      grokConfigured: Boolean(grok.webhookUrl && grok.webhookKey && grok.connectorToken),
      grokStats: await grokShadowStats(db, deps.now()),
      bar: GROK_READY
    });
  });

  app.put('/admin/strategy/generator', g.requireAdmin, g.requireStepUp, async c => {
    if (c.get('admin').role !== 'owner') return c.json({ ok: false, error: 'forbidden' }, 403);
    const body = z
      .object({ generator: z.enum(['engine', 'grok']), reason: z.string().trim().min(5, 'Give a short reason (5+ characters).').max(300) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ ok: false, error: 'invalid_input', message: body.error.issues[0]?.message }, 400);
    const before = await getGenerator(db);
    if (before.generator === body.data.generator) return c.json({ ok: false, error: 'unchanged' }, 400);
    const grok = deps.grok ?? {};
    if (body.data.generator === 'grok' && !(grok.webhookUrl && grok.webhookKey && grok.connectorToken)) {
      return c.json({ ok: false, error: 'not_configured', message: 'Grok research is not fully set up yet (see Grok research → Setup).' }, 400);
    }
    const next = { generator: body.data.generator, changedAt: deps.now().toISOString(), reason: body.data.reason };
    await setSetting(db, 'signal_generator', next, c.get('admin').adminId, deps.now());
    const stats = await grokShadowStats(db, deps.now());
    await g.audit(c, 'generator_changed', { from: before.generator, to: next.generator, reason: next.reason, grokStats: stats });
    return c.json({ ok: true, ...next });
  });

  app.put('/admin/strategy', g.requireAdmin, g.allow('analyst'), g.requireStepUp, async c => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const why = reason.safeParse(body?.reason);
    if (!why.success) return c.json({ ok: false, error: 'invalid_input', message: why.error.issues[0]?.message }, 400);
    const { reason: _r, ...values } = body ?? {};
    const parsed = strategySchema.safeParse(values);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return c.json({ ok: false, error: 'invalid_input', message: issue ? `${issue.path.join('.') || 'settings'}: ${issue.message}` : 'Check the settings.' }, 400);
    }
    const before = await getStrategy(db);
    const { version: _v, ...beforeValues } = before;
    const changed = Object.keys(parsed.data).filter(
      k => JSON.stringify((parsed.data as Record<string, unknown>)[k]) !== JSON.stringify((beforeValues as Record<string, unknown>)[k])
    );
    if (!changed.length) return c.json({ ok: false, error: 'unchanged', message: 'Nothing changed.' }, 400);
    const version = before.version + 1;
    const a = c.get('admin');
    await setSetting(db, 'strategy', { version, ...parsed.data }, a.adminId, deps.now());
    await g.audit(c, 'strategy_changed', {
      version,
      reason: why.data,
      changed,
      before: Object.fromEntries(changed.map(k => [k, (beforeValues as Record<string, unknown>)[k]])),
      after: Object.fromEntries(changed.map(k => [k, (parsed.data as Record<string, unknown>)[k]]))
    });
    return c.json({ ok: true, strategy: await getStrategy(db) });
  });

  async function closedSignals(months: number): Promise<Row[]> {
    const since = new Date(deps.now().getTime() - months * 31 * 864e5);
    const rows = await db
      .select({ s: signals, o: signalOutcomes })
      .from(signals)
      .innerJoin(signalOutcomes, eq(signalOutcomes.signalId, signals.id))
      .where(and(eq(signals.type, 'signal'), sql`${signals.status} <> 'rejected'`, gte(signals.createdAt, since)))
      .orderBy(desc(signals.createdAt));
    return rows.map(({ s, o }) => ({
      id: s.id,
      createdAt: s.createdAt,
      pair: s.pair ?? '',
      direction: s.direction ?? '',
      entry: Number(s.entry),
      stopLoss: Number(s.stopLoss),
      takeProfit: Number(s.takeProfit),
      confidence: s.confidence,
      source: s.generator === 'manual' ? 'manual' : s.generator === 'grok_bot' ? 'grok' : 'pipeline',
      strategyVersion: typeof (s.analysis as { strategyVersion?: unknown } | null)?.strategyVersion === 'number'
        ? ((s.analysis as { strategyVersion: number }).strategyVersion)
        : null,
      result: o.result,
      exitPrice: o.exitPrice === null ? null : Number(o.exitPrice),
      pips: o.pips === null ? null : Number(o.pips),
      closedAt: o.closedAt
    }));
  }

  async function closedShadow(months: number): Promise<Row[]> {
    const since = new Date(deps.now().getTime() - months * 31 * 864e5);
    const rows = await db
      .select()
      .from(shadowSignals)
      .where(and(eq(shadowSignals.status, 'closed'), gte(shadowSignals.createdAt, since)))
      .orderBy(desc(shadowSignals.createdAt));
    return rows.map(r => ({
      id: r.id,
      createdAt: r.createdAt,
      pair: r.pair,
      direction: r.direction,
      entry: Number(r.entry),
      stopLoss: Number(r.stopLoss),
      takeProfit: Number(r.takeProfit),
      confidence: r.confidence,
      source: 'grok' as const,
      strategyVersion: typeof (r.check as { strategyVersion?: unknown } | null)?.strategyVersion === 'number' ? (r.check as { strategyVersion: number }).strategyVersion : null,
      result: r.result!,
      exitPrice: r.exitPrice === null ? null : Number(r.exitPrice),
      pips: r.pips === null ? null : Number(r.pips),
      closedAt: r.closedAt!
    }));
  }

  const monthsParam = (v: string | undefined) => Math.max(1, Math.min(36, Number.parseInt(v ?? '', 10) || 12));

  app.get('/admin/track-record', g.requireAdmin, g.allow('analyst', 'finance', 'viewer'), async c => {
    const months = monthsParam(c.req.query('months'));
    const source = c.req.query('source');
    // "All" means what members got; Grok shadow trades are only shown on their own
    const grok = source === 'grok';
    let rows = grok ? await closedShadow(months) : await closedSignals(months);
    if (source === 'pipeline' || source === 'manual') rows = rows.filter(r => r.source === source);
    const [open] = grok
      ? await db.select({ n: sql<number>`count(*)::int` }).from(shadowSignals).where(eq(shadowSignals.status, 'open'))
      : await db
          .select({ n: sql<number>`count(*)::int` })
          .from(signals)
          .leftJoin(signalOutcomes, eq(signalOutcomes.signalId, signals.id))
          .where(and(eq(signals.type, 'signal'), eq(signals.status, 'live'), sql`${signalOutcomes.signalId} is null`));
    const table = <K extends string>(key: (r: Row) => K) =>
      [...groupBy(rows, key).entries()].map(([k, rs]) => ({ key: k, ...summarise(rs) }));
    return c.json({
      ok: true,
      months,
      open: open?.n ?? 0,
      total: summarise(rows),
      byMonth: table(r => r.createdAt.toISOString().slice(0, 7)).sort((a, b) => b.key.localeCompare(a.key)),
      byPair: table(r => r.pair).sort((a, b) => b.signals - a.signals),
      bySource: table(r => r.source),
      byDirection: table(r => r.direction)
    });
  });

  app.get('/admin/track-record.csv', g.requireAdmin, g.allow('analyst', 'finance', 'viewer'), async c => {
    const m = monthsParam(c.req.query('months'));
    const rows = c.req.query('source') === 'grok' ? await closedShadow(m) : await closedSignals(m);
    const head = ['sent_utc', 'pair', 'direction', 'entry', 'stop_loss', 'take_profit', 'confidence', 'source', 'strategy_version', 'result', 'exit_price', 'pips', 'closed_utc'];
    const lines = rows.map(r =>
      [r.createdAt, r.pair, r.direction, r.entry, r.stopLoss, r.takeProfit, r.confidence, r.source, r.strategyVersion, r.result, r.exitPrice, r.pips, r.closedAt]
        .map(csvCell)
        .join(',')
    );
    await g.audit(c, 'track_record_exported', { rows: rows.length });
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="auralis-track-record-${deps.now().toISOString().slice(0, 10)}.csv"`);
    return c.body([head.join(','), ...lines].join('\n') + '\n');
  });

  return app;
}

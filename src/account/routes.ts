/**
 * Account routes used by the website (P1-12):
 *
 *  GET  /signals?limit=20      signals the user's plan allows, newest first
 *                              (Free: tips plus the first trade signal of each UTC day)
 *  GET  /research              Premium: research trades (shadow trades that passed the checks,
 *                              tracked against real prices but never sent as signals) and their
 *                              own results, kept apart from the signal record. Free: premium:false.
 *                              Where the research comes from is not named to members.
 *  POST /me/delete             deletes the account (stops Paystack renewal first)
 *  POST /enterprise/inquiry    enterprise contact form, emailed to ENQUIRY_EMAIL
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AuthEnv } from '../auth/routes.js';
import { auditLog, shadowSignals, signalOutcomes, signals, subscriptions, users } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { log } from '../lib/observe.js';
import { validateTradeLevels } from '../signals/levels.js';
import { orderStateOf } from '../signals/orders.js';
import { deleteAccount } from './delete.js';

/** Why a research trade was stopped, in members' words (the checks' own text is written for the engine). */
export function whyRejected(reason: string, pair: string) {
  const pct = reason.match(/is ([\d.]+)% from the price .*limit is ([\d.]+)%/);
  if (pct) return `Its entry was too far from the price (${pct[1]}% away; the limit is ${pct[2]}%).`;
  const rr = reason.match(/risk:reward (1:[\d.]+) is below (1:[\d.]+)/);
  if (rr) return `The reward was too small for the risk (${rr[1]}; the minimum is ${rr[2]}).`;
  if (/needs (SL|TP) </.test(reason)) return 'Its stop loss or take profit was on the wrong side of the entry.';
  if (/still open/.test(reason)) return `Another research trade on ${pair} was already running.`;
  if (/switched off/.test(reason)) return `${pair} isn't one of the pairs we trade right now.`;
  if (/market is closed/.test(reason)) return 'The forex market was closed.';
  if (/No recent price/.test(reason)) return 'There was no fresh price to check it against.';
  if (/invalid|missing/.test(reason)) return 'Its levels were incomplete.';
  return "It didn't pass our checks.";
}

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
    const now = deps.now();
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
          pips: o ? num(o.pips) : null,
          orderType: s.orderType,
          validUntil: s.validUntil,
          checkedAt: s.checkedAt,
          /** still valid to place? (signals sent before order types have none) */
          order: o || s.type !== 'signal' ? null : orderStateOf(s, now)
        };
      })
    });
  });

  app.get('/research', requireSession, async c => {
    const { premium } = await currentPlan(c.get('user').id);
    if (!premium) return c.json({ ok: true, premium: false });
    const now = deps.now();
    const all = await db.select().from(shadowSignals).orderBy(desc(shadowSignals.createdAt)).limit(800);
    type Row = (typeof all)[number];
    const num = (v: string | null) => (v === null ? null : Number(v));
    /** result in units of risk: how far price went from entry to exit, over the stop distance */
    const rOf = (t: Row) => {
      if (t.exitPrice === null || (t.result !== 'tp_hit' && t.result !== 'sl_hit' && t.result !== 'expired')) return null;
      const entry = Number(t.entry);
      const risk = Math.abs(entry - Number(t.stopLoss));
      if (!risk) return null;
      const move = (Number(t.exitPrice) - entry) * (t.direction === 'BUY' ? 1 : -1);
      return Math.round((move / risk) * 100) / 100;
    };
    const statsOf = (rows: Row[]) => {
      const done = rows.filter(t => t.result !== null);
      const tp = done.filter(t => t.result === 'tp_hit').length;
      const sl = done.filter(t => t.result === 'sl_hit').length;
      const rs = done.map(rOf).filter((r): r is number => r !== null);
      return {
        closed: done.length,
        takeProfit: tp,
        stopLoss: sl,
        otherClosed: done.length - tp - sl,
        winRate: tp + sl ? Math.round((tp / (tp + sl)) * 100) : null,
        netR: Math.round(rs.reduce((a, b) => a + b, 0) * 100) / 100
      };
    };
    // the source is internal: keep its name out of what members read
    const note = (v: string) => v.replace(/\bgrok(\s*bot)?\b/gi, 'our research').trim();
    const view = (t: Row) => ({
      id: t.id,
      timestamp: t.createdAt,
      pair: t.pair,
      direction: t.direction,
      entry: num(t.entry),
      stopLoss: num(t.stopLoss),
      takeProfit: num(t.takeProfit),
      confidence: t.confidence,
      note: note(t.reason),
      orderType: t.orderType,
      validUntil: t.validUntil,
      order: t.result === null ? orderStateOf(t, now) : null,
      checkedAt: t.checkedAt,
      result: t.result,
      pips: num(t.pips),
      r: rOf(t),
      closedAt: t.closedAt
    });
    const tracked = all.filter(t => t.status !== 'rejected');
    const rejected = all.filter(t => t.status === 'rejected');
    return c.json({
      ok: true,
      premium: true,
      stats: { open: tracked.length - tracked.filter(t => t.result !== null).length, ...statsOf(tracked), since: tracked.at(-1)?.createdAt ?? null },
      rejectedStats: { total: rejected.length, ...statsOf(rejected) },
      trades: tracked.slice(0, 60).map(t => ({ ...view(t), status: t.status })),
      rejected: rejected.slice(0, 60).map(t => ({
        ...view(t),
        status: t.status,
        why: whyRejected(t.rejectReason ?? '', t.pair),
        /** levels make a trade, so the hourly check follows it */
        scoreable: (() => {
          try {
            validateTradeLevels(t, 0);
            return true;
          } catch {
            return false;
          }
        })()
      }))
    });
  });

  app.post('/me/delete', requireSession, async c => {
    const outcome = await deleteAccount(deps, c.get('user').id, { userId: c.get('user').id });
    if (outcome === 'cancel_unavailable') return c.json({ ok: false, error: 'cancel_unavailable' }, 409);
    if (outcome === 'payment_provider_error') return c.json({ ok: false, error: 'payment_provider_error' }, 502);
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

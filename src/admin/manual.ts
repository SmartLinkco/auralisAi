/**
 * P5-07 manual signals and tips (Owner, Signals analyst).
 *
 *  POST /admin/publish/preview   validates and returns exactly what members will get: the email,
 *                                the SMS text, and how many people each goes to. Sends nothing.
 *  POST /admin/publish           the same checks again, then saves and delivers through the
 *                                normal email and SMS paths. Needs a fresh authenticator code and
 *                                a one-time `key` from the form, so a double click sends once.
 *
 * A manual signal passes the pipeline's own rules: one of the 8 pairs, the market open, stop loss
 * and take profit on the right sides, and the strategy's minimum risk:reward and maximum entry
 * distance from the live price (1:1 and 0.3% by default). It is stored with generator 'manual', so history and the track record keep it apart.
 */
import { and, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { signalDeliveries, signals, subscriptions, users } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { deliverSignal } from '../emails/deliverSignal.js';
import { signalEmail, type SignalEmailData } from '../emails/templates.js';
import { signalSms, deliverSignalSms } from '../sms/deliverSms.js';
import { RejectedSignal, validateTradeLevels } from '../signals/levels.js';
import { isForexClosed, PAIRS } from '../signals/marketData.js';
import { getStrategy } from '../signals/strategy.js';
import { orderPlan } from '../signals/orders.js';
import type { adminAuth, AdminEnv } from './auth.js';

type Guards = ReturnType<typeof adminAuth>;

const price = z.number().positive().finite();
const signalInput = z.object({
  type: z.literal('signal'),
  pair: z.enum(PAIRS),
  direction: z.enum(['BUY', 'SELL']),
  entry: price,
  stopLoss: price,
  takeProfit: price,
  confidence: z.number().int().min(50).max(100).nullable().optional(),
  insight: z.string().trim().min(20, 'Explain the setup in at least 20 characters').max(2000)
});
const tipInput = z.object({
  type: z.literal('tip'),
  title: z.string().trim().min(5).max(120),
  intro: z.string().trim().min(20, 'Write an intro of at least 20 characters').max(1000),
  points: z.array(z.string().trim().min(3).max(200)).min(1).max(8)
});
const input = z.discriminatedUnion('type', [signalInput, tipInput]);
type Input = z.infer<typeof input>;

type Prepared =
  | { ok: true; data: SignalEmailData; check: Record<string, unknown> | null }
  | { ok: false; status: 400 | 409 | 502 | 503; error: string; message: string };

export function manualRoutes(deps: Deps, g: Guards) {
  const { db } = deps;
  const app = new Hono<AdminEnv>();

  /** Validates and builds the message. Signals also get a live price check. */
  async function prepare(i: Input): Promise<Prepared> {
    if (i.type === 'tip') {
      const insight = `${i.intro}\n\n${i.points.map(p => `• ${p}`).join('\n')}`;
      return {
        ok: true,
        check: null,
        data: { type: 'tip', pair: null, direction: null, entry: null, stopLoss: null, takeProfit: null, confidence: null, title: i.title, insight }
      };
    }
    if (isForexClosed(deps.now())) {
      return { ok: false, status: 409, error: 'market_closed', message: 'The forex market is closed. Signals can be sent from Sunday 22:00 UTC.' };
    }
    const strategy = await getStrategy(db);
    let levels: ReturnType<typeof validateTradeLevels>;
    try {
      levels = validateTradeLevels(i, strategy.minRiskReward);
    } catch (err) {
      if (err instanceof RejectedSignal) return { ok: false, status: 400, error: 'rejected', message: err.message };
      throw err;
    }
    if (!deps.marketData) return { ok: false, status: 503, error: 'not_configured', message: 'Live prices are not set up on this server.' };
    let live: number | undefined;
    try {
      live = (await deps.marketData.hourly([i.pair]))[i.pair]?.[0]?.close;
    } catch {
      live = undefined;
    }
    if (!live) return { ok: false, status: 502, error: 'no_price', message: `Couldn't get the live ${i.pair} price. Try again in a minute.` };
    const distance = Math.abs(levels.entry - live) / live;
    if (distance > strategy.maxEntryDistancePct / 100) {
      return {
        ok: false,
        status: 400,
        error: 'rejected',
        message: `Entry ${levels.entry} is ${(distance * 100).toFixed(2)}% from the live price ${live}; the limit is ${strategy.maxEntryDistancePct}%.`
      };
    }
    return {
      ok: true,
      check: {
        livePrice: live,
        distancePct: Math.round(distance * 10000) / 100,
        riskReward: levels.riskReward,
        stopLossPips: levels.stopLossPips,
        takeProfitPips: levels.takeProfitPips
      },
      data: {
        type: 'signal',
        pair: levels.pair,
        direction: levels.direction,
        entry: String(levels.entry),
        stopLoss: String(levels.stopLoss),
        takeProfit: String(levels.takeProfit),
        confidence: i.confidence ?? null,
        title: null,
        insight: i.insight
      }
    };
  }

  /** Who it goes to, by the same rules the delivery uses. */
  async function audience(type: 'signal' | 'tip') {
    const now = deps.now();
    const rows = await db
      .select({
        id: users.id,
        premium: sql<boolean>`coalesce(${subscriptions.plan} = 'premium' and ${subscriptions.expiresAt} > ${now}, false)`,
        sms: sql<boolean>`${users.signalSms} and ${users.phone} is not null`
      })
      .from(users)
      .leftJoin(subscriptions, and(eq(subscriptions.userId, users.id), sql`${subscriptions.status} in ('active', 'cancelled')`))
      .where(and(eq(users.status, 'active'), eq(users.signalEmails, true)));
    const premium = rows.filter(r => r.premium);
    let free = rows.filter(r => !r.premium);
    let freeSkipped = 0;
    if (type === 'signal' && free.length) {
      const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const had = await db
        .selectDistinct({ userId: signalDeliveries.userId })
        .from(signalDeliveries)
        .innerJoin(signals, eq(signals.id, signalDeliveries.signalId))
        .where(
          and(
            inArray(signalDeliveries.userId, free.map(f => f.id)),
            eq(signalDeliveries.channel, 'email'),
            eq(signals.type, 'signal'),
            gte(signalDeliveries.sentAt, dayStart)
          )
        );
      const set = new Set(had.map(h => h.userId));
      freeSkipped = free.filter(f => set.has(f.id)).length;
      free = free.filter(f => !set.has(f.id));
    }
    // SMS goes to Premium with a phone and SMS on, whether or not they take signal emails
    const [smsRow] =
      type === 'signal' && deps.sms
        ? await db
            .select({ n: sql<number>`count(*)::int` })
            .from(users)
            .innerJoin(subscriptions, eq(subscriptions.userId, users.id))
            .where(
              and(
                eq(users.status, 'active'),
                eq(users.signalSms, true),
                isNotNull(users.phone),
                eq(subscriptions.plan, 'premium'),
                sql`${subscriptions.status} in ('active', 'cancelled')`,
                sql`${subscriptions.expiresAt} > ${now}`
              )
            )
        : [{ n: 0 }];
    return { emailPremium: premium.length, emailFree: free.length, freeSkipped, sms: smsRow?.n ?? 0, smsConfigured: Boolean(deps.sms) };
  }

  async function recentSignal() {
    const { signalGapHours } = await getStrategy(db);
    const [r] = await db
      .select({ at: signals.createdAt, pair: signals.pair, generator: signals.generator })
      .from(signals)
      .where(and(eq(signals.type, 'signal'), sql`${signals.status} <> 'rejected'`, gte(signals.createdAt, new Date(deps.now().getTime() - signalGapHours * 3600e3))))
      .orderBy(desc(signals.createdAt))
      .limit(1);
    return r ?? null;
  }

  const fail = (c: Context, p: Extract<Prepared, { ok: false }>) => c.json({ ok: false, error: p.error, message: p.message }, p.status);
  const parse = async (c: Context) => {
    const r = input.safeParse(await c.req.json().catch(() => null));
    return r.success ? { ok: true as const, data: r.data } : { ok: false as const, message: r.error.issues[0]?.message ?? 'Check the form.' };
  };

  app.post('/admin/publish/preview', g.requireAdmin, g.allow('analyst'), async c => {
    const parsed = await parse(c);
    if (!parsed.ok) return c.json({ ok: false, error: 'invalid_input', message: parsed.message }, 400);
    const p = await prepare(parsed.data);
    if (!p.ok) return fail(c, p);
    const plan =
      p.data.type === 'signal' && p.check
        ? orderPlan({ direction: p.data.direction as 'BUY' | 'SELL', entry: Number(p.data.entry), stopLoss: Number(p.data.stopLoss) }, Number(p.check.livePrice), deps.now())
        : {};
    const mail = signalEmail(c.get('admin').email, { ...p.data, ...plan }, { dashboard: `${deps.appUrl ?? ''}/dashboard`, unsubscribe: `${deps.appUrl ?? ''}/` });
    return c.json({
      ok: true,
      check: p.check,
      email: { subject: mail.subject, html: mail.html, text: mail.text },
      sms: p.data.type === 'signal' ? signalSms({ ...p.data, ...plan }, deps.appUrl) : null,
      audience: await audience(p.data.type),
      recentSignal: p.data.type === 'signal' ? await recentSignal() : null
    });
  });

  app.post('/admin/publish', g.requireAdmin, g.allow('analyst'), g.requireStepUp, async c => {
    const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null;
    const key = z.uuid().safeParse(body?.key);
    if (!key.success) return c.json({ ok: false, error: 'invalid_input', message: 'Missing send key. Reload the page.' }, 400);
    const parsed = input.safeParse(body);
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_input', message: parsed.error.issues[0]?.message }, 400);

    const rate = await deps.limiter.hit('admin-publish', 6, 3600);
    if (!rate.allowed) return c.json({ ok: false, error: 'rate_limited', retryAfter: rate.retryAfter }, 429);

    const p = await prepare(parsed.data);
    if (!p.ok) return fail(c, p);
    // used up only once the checks pass, so a rejected attempt can be fixed and sent
    const once = await deps.limiter.hit(`admin-publish-key:${key.data}`, 1, 86400);
    if (!once.allowed) return c.json({ ok: false, error: 'duplicate', message: 'This was already sent.' }, 409);
    const a = c.get('admin');
    const now = deps.now();
    const isSignal = p.data.type === 'signal';
    const [saved] = await db
      .insert(signals)
      .values({
        type: p.data.type,
        pair: p.data.pair,
        direction: p.data.direction as 'BUY' | 'SELL' | null,
        entry: p.data.entry,
        stopLoss: p.data.stopLoss,
        takeProfit: p.data.takeProfit,
        confidence: p.data.confidence,
        title: p.data.title,
        insight: p.data.insight,
        generator: isSignal ? 'manual' : 'manual_tip',
        status: isSignal ? 'live' : 'educational',
        ...(isSignal && p.check
          ? orderPlan(
              { direction: p.data.direction as 'BUY' | 'SELL', entry: Number(p.data.entry), stopLoss: Number(p.data.stopLoss) },
              Number(p.check.livePrice),
              now
            )
          : {}),
        createdAt: now,
        analysis: { manual: true, by: a.email, ...(p.check ?? {}) }
      })
      .returning({ id: signals.id });
    const delivery = await deliverSignal(deps, saved!.id);
    const sms = isSignal ? await deliverSignalSms(deps, saved!.id) : null;
    await g.audit(c, isSignal ? 'manual_signal' : 'manual_tip', {
      signalId: saved!.id,
      ...(isSignal
        ? { pair: p.data.pair, direction: p.data.direction, entry: p.data.entry, stopLoss: p.data.stopLoss, takeProfit: p.data.takeProfit, ...p.check }
        : { title: p.data.title }),
      emails: delivery.sent,
      emailFailed: delivery.failed,
      sms: sms?.sent ?? 0,
      smsFailed: sms?.failed ?? 0
    });
    if (delivery.failed) await deps.alert('signal_email_failed', `${delivery.failed} emails of a manual ${p.data.type} failed to send`, { ...delivery });
    if (sms?.failed) await deps.alert('signal_sms_failed', `${sms.failed} SMS of a manual signal failed: ${sms.error ?? 'unknown error'}`, { ...sms });
    return c.json({ ok: true, signalId: saved!.id, delivery, sms });
  });

  return app;
}

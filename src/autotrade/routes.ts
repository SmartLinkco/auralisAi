/**
 * Auto-trading for Premium members (MT5, through the Auralis Expert Advisor the member runs).
 *
 * Member (logged in):
 *   GET    /autotrade                       accounts, recent executions, defaults
 *   POST   /autotrade/accounts              {label} → a new account and its EA key (shown once)
 *   PATCH  /autotrade/accounts/:id          {label?, settings?, enabled?, consent?}
 *   POST   /autotrade/accounts/:id/key      a new EA key; the old one stops working
 *   DELETE /autotrade/accounts/:id          disconnect (history is kept)
 *
 * EA (Authorization: Bearer <EA key>):
 *   POST   /autotrade/ea/sync               report the terminal's account; get settings, new
 *                                           signals to trade, and signals whose trades to close
 *   POST   /autotrade/ea/report             what happened to a signal: placed, filled, skipped,
 *                                           failed, closed (with profit) or cancelled
 *
 * Each signal goes to an account once (a row in trade_executions claims it), only within
 * MAX_SIGNAL_AGE_MIN of being published and never from before the account was switched on.
 * Nothing is sent while the member isn't Premium, the account is off, or the admin has paused
 * auto-trading.
 */
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { clientIp, type AuthEnv } from '../auth/routes.js';
import { signalOutcomes, signals, subscriptions, tradeExecutions, tradingAccounts, users } from '../db/schema.js';
import type { Db, Deps } from '../deps.js';
import { randomToken, sha256Hex } from '../lib/crypto.js';
import { getSetting } from '../lib/settings.js';
import { FILL_WINDOW_HOURS } from '../signals/outcomes.js';
import { DEFAULT_SETTINGS, EA_VERSION, MAX_ACCOUNTS, MAX_SIGNAL_AGE_MIN, OFFLINE_AFTER_MIN, POLL_SECONDS, readSettings, settingsSchema } from './settings.js';

export interface AutotradePause {
  paused: boolean;
  reason?: string;
  at?: string;
  by?: string;
  /** signals published before this are never traded (none from while it was paused) */
  resumedAt?: string;
}
export const autotradePause = (db: Db) => getSetting<AutotradePause>(db, 'autotrade_paused', { paused: false });

export async function isPremium(db: Db, userId: string, now: Date) {
  const [sub] = await db
    .select({ plan: subscriptions.plan, expiresAt: subscriptions.expiresAt })
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, userId), sql`${subscriptions.status} in ('active', 'cancelled')`))
    .limit(1);
  return sub?.plan === 'premium' && sub.expiresAt !== null && sub.expiresAt > now;
}

const num = (v: string | null) => (v === null ? null : Number(v));
const newKey = () => `aur_${randomToken()}`;

type Account = typeof tradingAccounts.$inferSelect;
export const accountView = (a: Account, now: Date) => ({
  id: a.id,
  label: a.label,
  platform: a.platform,
  keyPrefix: a.keyPrefix,
  enabled: a.enabled,
  consented: a.consentAt !== null,
  settings: readSettings(a.settings),
  broker: a.broker,
  server: a.server,
  login: a.login,
  accountType: a.accountType,
  currency: a.currency,
  balance: num(a.balance),
  equity: num(a.equity),
  eaVersion: a.eaVersion,
  lastSeenAt: a.lastSeenAt,
  online: a.lastSeenAt !== null && now.getTime() - a.lastSeenAt.getTime() < OFFLINE_AFTER_MIN * 60_000,
  createdAt: a.createdAt
});

const labelSchema = z.string().trim().min(1).max(40);
const patchSchema = z
  .object({
    label: labelSchema.optional(),
    settings: settingsSchema.optional(),
    enabled: z.boolean().optional(),
    consent: z.literal(true).optional()
  })
  .strict();

const syncSchema = z.object({
  version: z.string().max(20).optional(),
  account: z
    .object({
      login: z.union([z.string(), z.number()]).optional(),
      server: z.string().max(100).optional(),
      broker: z.string().max(100).optional(),
      type: z.enum(['demo', 'real', 'contest']).optional(),
      currency: z.string().max(10).optional(),
      balance: z.number().finite().optional(),
      equity: z.number().finite().optional()
    })
    .optional()
});

const reportSchema = z.object({
  signalId: z.string().uuid(),
  status: z.enum(['placed', 'filled', 'skipped', 'failed', 'closed', 'cancelled']),
  reason: z.string().max(300).optional(),
  ticket: z.union([z.string().max(40), z.number()]).optional(),
  lots: z.number().min(0).max(1000).optional(),
  price: z.number().positive().optional(),
  profit: z.number().finite().optional()
});

/** Statuses that may follow each one (the EA can retry, but never go backwards). */
const NEXT: Record<string, string[]> = {
  sent: ['placed', 'filled', 'skipped', 'failed', 'cancelled'],
  placed: ['filled', 'cancelled', 'failed', 'closed'],
  filled: ['closed'],
  skipped: [],
  failed: [],
  closed: [],
  cancelled: []
};

export function autotradeRoutes(deps: Deps, requireSession: MiddlewareHandler<AuthEnv>) {
  const { db } = deps;
  const app = new Hono<AuthEnv>();

  const own = async (userId: string, id: string) => {
    if (!z.string().uuid().safeParse(id).success) return null;
    const [a] = await db
      .select()
      .from(tradingAccounts)
      .where(and(eq(tradingAccounts.id, id), eq(tradingAccounts.userId, userId), isNull(tradingAccounts.revokedAt)))
      .limit(1);
    return a ?? null;
  };

  // ---------- member ----------

  app.get('/autotrade', requireSession, async c => {
    const user = c.get('user');
    const now = deps.now();
    const [premium, pause, accounts] = await Promise.all([
      isPremium(db, user.id, now),
      autotradePause(db),
      db
        .select()
        .from(tradingAccounts)
        .where(and(eq(tradingAccounts.userId, user.id), isNull(tradingAccounts.revokedAt)))
        .orderBy(tradingAccounts.createdAt)
    ]);
    const ids = accounts.map(a => a.id);
    const executions = ids.length
      ? await db
          .select({ e: tradeExecutions, s: { pair: signals.pair, direction: signals.direction, entry: signals.entry, createdAt: signals.createdAt } })
          .from(tradeExecutions)
          .innerJoin(signals, eq(signals.id, tradeExecutions.signalId))
          .where(inArray(tradeExecutions.accountId, ids))
          .orderBy(desc(tradeExecutions.createdAt))
          .limit(50)
      : [];
    return c.json({
      ok: true,
      premium,
      paused: pause.paused,
      maxAccounts: MAX_ACCOUNTS,
      defaults: DEFAULT_SETTINGS,
      eaVersion: EA_VERSION,
      apiUrl: deps.appUrl ?? '',
      accounts: accounts.map(a => accountView(a, now)),
      executions: executions.map(({ e, s }) => ({
        id: e.id,
        accountId: e.accountId,
        signalId: e.signalId,
        pair: s.pair,
        direction: s.direction,
        status: e.status,
        reason: e.reason,
        ticket: e.ticket,
        lots: num(e.lots),
        price: num(e.price),
        profit: num(e.profit),
        at: e.createdAt,
        updatedAt: e.updatedAt
      }))
    });
  });

  app.post('/autotrade/accounts', requireSession, async c => {
    const user = c.get('user');
    const parsed = z.object({ label: labelSchema }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
    if (!(await isPremium(db, user.id, deps.now()))) return c.json({ ok: false, error: 'premium_required' }, 403);
    const [{ n }] = (await db
      .select({ n: sql<number>`count(*)::int` })
      .from(tradingAccounts)
      .where(and(eq(tradingAccounts.userId, user.id), isNull(tradingAccounts.revokedAt)))) as [{ n: number }];
    if (n >= MAX_ACCOUNTS) return c.json({ ok: false, error: 'too_many_accounts' }, 409);
    const key = newKey();
    const [a] = await db
      .insert(tradingAccounts)
      .values({ userId: user.id, label: parsed.data.label, keyHash: sha256Hex(key), keyPrefix: key.slice(0, 10), settings: DEFAULT_SETTINGS })
      .returning();
    return c.json({ ok: true, account: accountView(a!, deps.now()), key });
  });

  app.patch('/autotrade/accounts/:id', requireSession, async c => {
    const user = c.get('user');
    const a = await own(user.id, c.req.param('id'));
    if (!a) return c.json({ ok: false, error: 'not_found' }, 404);
    const parsed = patchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
    const p = parsed.data;
    const now = deps.now();
    const set: Partial<typeof tradingAccounts.$inferInsert> = { updatedAt: now };
    if (p.label) set.label = p.label;
    if (p.settings) set.settings = p.settings;
    if (p.consent && !a.consentAt) set.consentAt = now;
    if (p.enabled === true && !a.enabled) {
      if (!(await isPremium(db, user.id, now))) return c.json({ ok: false, error: 'premium_required' }, 403);
      if (!a.consentAt && !p.consent) return c.json({ ok: false, error: 'consent_required' }, 400);
      set.enabled = true;
      set.enabledAt = now;
    }
    if (p.enabled === false) set.enabled = false;
    const [next] = await db.update(tradingAccounts).set(set).where(eq(tradingAccounts.id, a.id)).returning();
    return c.json({ ok: true, account: accountView(next!, now) });
  });

  app.post('/autotrade/accounts/:id/key', requireSession, async c => {
    const a = await own(c.get('user').id, c.req.param('id'));
    if (!a) return c.json({ ok: false, error: 'not_found' }, 404);
    const key = newKey();
    await db
      .update(tradingAccounts)
      .set({ keyHash: sha256Hex(key), keyPrefix: key.slice(0, 10), updatedAt: deps.now() })
      .where(eq(tradingAccounts.id, a.id));
    return c.json({ ok: true, key });
  });

  app.delete('/autotrade/accounts/:id', requireSession, async c => {
    const a = await own(c.get('user').id, c.req.param('id'));
    if (!a) return c.json({ ok: false, error: 'not_found' }, 404);
    // the key can never authenticate again: replace its hash with an unguessable one
    await db
      .update(tradingAccounts)
      .set({ enabled: false, revokedAt: deps.now(), keyHash: `revoked:${sha256Hex(randomToken())}`, updatedAt: deps.now() })
      .where(eq(tradingAccounts.id, a.id));
    return c.json({ ok: true });
  });

  // ---------- EA ----------

  const eaAccount = async (header: string | undefined) => {
    const m = /^Bearer\s+(aur_[A-Za-z0-9_-]{20,100})\s*$/.exec(header ?? '');
    if (!m) return null;
    const [row] = await db
      .select({ a: tradingAccounts, status: users.status })
      .from(tradingAccounts)
      .innerJoin(users, eq(users.id, tradingAccounts.userId))
      .where(and(eq(tradingAccounts.keyHash, sha256Hex(m[1]!)), isNull(tradingAccounts.revokedAt)))
      .limit(1);
    return row && row.status === 'active' ? row.a : null;
  };

  const eaGate: MiddlewareHandler<{ Variables: { account: Account } }> = async (c, next) => {
    const a = await eaAccount(c.req.header('authorization'));
    if (!a) {
      const r = await deps.limiter.hit(`ea-bad:${clientIp(c)}`, 30, 3600);
      return c.json({ ok: false, error: r.allowed ? 'invalid_key' : 'rate_limited' }, r.allowed ? 401 : 429);
    }
    const r = await deps.limiter.hit(`ea:${a.id}`, 400, 3600);
    if (!r.allowed) return c.json({ ok: false, error: 'rate_limited' }, 429);
    c.set('account', a);
    await next();
  };

  const ea = new Hono<{ Variables: { account: Account } }>();

  ea.post('/autotrade/ea/sync', eaGate, async c => {
    const a = c.get('account');
    const now = deps.now();
    const parsed = syncSchema.safeParse(await c.req.json().catch(() => ({})));
    const info = parsed.success ? parsed.data : {};
    const r = info.account ?? {};
    await db
      .update(tradingAccounts)
      .set({
        lastSeenAt: now,
        eaVersion: info.version ?? a.eaVersion,
        ...(r.login !== undefined ? { login: String(r.login).slice(0, 40) } : {}),
        ...(r.server ? { server: r.server } : {}),
        ...(r.broker ? { broker: r.broker } : {}),
        ...(r.type ? { accountType: r.type } : {}),
        ...(r.currency ? { currency: r.currency } : {}),
        ...(r.balance !== undefined ? { balance: r.balance.toFixed(2) } : {}),
        ...(r.equity !== undefined ? { equity: r.equity.toFixed(2) } : {})
      })
      .where(eq(tradingAccounts.id, a.id));

    const settings = readSettings(a.settings);
    const [premium, pause] = await Promise.all([isPremium(db, a.userId, now), autotradePause(db)]);
    const reason = !premium ? 'premium_required' : pause.paused ? 'paused_by_auralis' : !a.enabled ? 'switched_off' : null;

    // Trades to close: a pending order whose signal has ended for any reason; a filled trade whose
    // signal Auralis cancelled or expired (if the member chose to close those).
    const ended = await db
      .select({ signalId: tradeExecutions.signalId, status: tradeExecutions.status, result: signalOutcomes.result })
      .from(tradeExecutions)
      .innerJoin(signalOutcomes, eq(signalOutcomes.signalId, tradeExecutions.signalId))
      .where(and(eq(tradeExecutions.accountId, a.id), inArray(tradeExecutions.status, ['placed', 'filled'])));
    const close = ended
      .filter(x => x.status === 'placed' || (settings.closeOnSignalEnd && ['cancelled', 'expired', 'not_filled'].includes(x.result)))
      .map(x => x.signalId);

    const toTrade: Array<Record<string, unknown>> = [];
    if (!reason && a.enabledAt) {
      const since = new Date(
        Math.max(a.enabledAt.getTime(), pause.resumedAt ? Date.parse(pause.resumedAt) : 0, now.getTime() - MAX_SIGNAL_AGE_MIN * 60_000)
      );
      const fresh = await db
        .select({ s: signals })
        .from(signals)
        .leftJoin(signalOutcomes, eq(signalOutcomes.signalId, signals.id))
        .leftJoin(tradeExecutions, and(eq(tradeExecutions.signalId, signals.id), eq(tradeExecutions.accountId, a.id)))
        .where(and(eq(signals.type, 'signal'), eq(signals.status, 'live'), gte(signals.createdAt, since), isNull(signalOutcomes.signalId), isNull(tradeExecutions.id)))
        .orderBy(signals.createdAt)
        .limit(10);
      for (const { s } of fresh) {
        const skip = !settings.pairs.includes(s.pair as never)
          ? `${s.pair} is not in your pairs`
          : s.confidence !== null && s.confidence < settings.minConfidence
            ? `Confidence ${s.confidence} is below your minimum of ${settings.minConfidence}`
            : null;
        const [claimed] = await db
          .insert(tradeExecutions)
          .values({ accountId: a.id, signalId: s.id, status: skip ? 'skipped' : 'sent', reason: skip, createdAt: now, updatedAt: now })
          .onConflictDoNothing()
          .returning({ id: tradeExecutions.id });
        if (!claimed || skip) continue; // another sync got it first, or filtered out
        toTrade.push({
          id: s.id,
          pair: s.pair,
          symbol: s.pair!.replace('/', ''),
          direction: s.direction,
          entry: Number(s.entry),
          stopLoss: Number(s.stopLoss),
          takeProfit: Number(s.takeProfit),
          confidence: s.confidence,
          createdAt: s.createdAt,
          expiresAt: new Date(s.createdAt.getTime() + FILL_WINDOW_HOURS * 3600_000)
        });
      }
    }

    // What the server thinks is still working on this account, so the EA can report fills and closes
    // without keeping its own state (it survives terminal restarts).
    const working = await db
      .select({ signalId: tradeExecutions.signalId, status: tradeExecutions.status, createdAt: signals.createdAt })
      .from(tradeExecutions)
      .innerJoin(signals, eq(signals.id, tradeExecutions.signalId))
      .where(and(eq(tradeExecutions.accountId, a.id), inArray(tradeExecutions.status, ['placed', 'filled'])))
      .orderBy(desc(tradeExecutions.createdAt))
      .limit(50);

    const body = {
      ok: true,
      trading: !reason,
      reason,
      latestVersion: EA_VERSION,
      pollSeconds: POLL_SECONDS,
      settings,
      signals: toTrade,
      close,
      working: working.map(w => ({ signalId: w.signalId, status: w.status, createdAt: w.createdAt }))
    };
    if (!(c.req.header('accept') ?? '').includes('text/plain')) return c.json(body);

    // The EA (MQL5 has no JSON parser) reads one key=value per line.
    const unix = (d: Date) => Math.floor(d.getTime() / 1000);
    const lines = [
      'ok=1',
      `trading=${body.trading ? 1 : 0}`,
      `reason=${reason ?? ''}`,
      `latest=${EA_VERSION}`,
      `poll=${POLL_SECONDS}`,
      `sizing=${settings.sizing}`,
      `riskPct=${settings.riskPct}`,
      `lots=${settings.lots}`,
      `maxOpen=${settings.maxOpenTrades}`,
      `maxDailyLossPct=${settings.maxDailyLossPct}`,
      `entry=${settings.entry}`,
      `maxSlippagePips=${settings.maxSlippagePips}`,
      `breakeven=${settings.breakeven ? 1 : 0}`,
      // sig=id|symbol|direction|entry|stopLoss|takeProfit|expires (unix UTC)
      ...toTrade.map(s => `sig=${[s.id, s.symbol, s.direction, s.entry, s.stopLoss, s.takeProfit, unix(s.expiresAt as Date)].join('|')}`),
      ...close.map(id => `close=${id}`),
      // work=id|placed or filled|signal time (unix UTC)
      ...working.map(w => `work=${w.signalId}|${w.status}|${unix(w.createdAt)}`)
    ];
    return c.text(lines.join('\n') + '\n');
  });

  ea.post('/autotrade/ea/report', eaGate, async c => {
    const a = c.get('account');
    const parsed = reportSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
    const p = parsed.data;
    const [e] = await db
      .select()
      .from(tradeExecutions)
      .where(and(eq(tradeExecutions.accountId, a.id), eq(tradeExecutions.signalId, p.signalId)))
      .limit(1);
    if (!e) return c.json({ ok: false, error: 'not_found' }, 404);
    if (e.status !== p.status && !NEXT[e.status]!.includes(p.status)) return c.json({ ok: true, ignored: true, status: e.status });
    await db
      .update(tradeExecutions)
      .set({
        status: p.status,
        updatedAt: deps.now(),
        ...(p.reason !== undefined ? { reason: p.reason } : {}),
        ...(p.ticket !== undefined ? { ticket: String(p.ticket) } : {}),
        ...(p.lots !== undefined ? { lots: p.lots.toFixed(2) } : {}),
        ...(p.price !== undefined ? { price: String(p.price) } : {}),
        ...(p.profit !== undefined ? { profit: p.profit.toFixed(2) } : {})
      })
      .where(eq(tradeExecutions.id, e.id));
    return c.json({ ok: true });
  });

  app.route('/', ea as unknown as Hono<AuthEnv>);
  return app;
}

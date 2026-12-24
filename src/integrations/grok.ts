/**
 * Grok Bot research routine, in shadow.
 *
 *  1. triggerGrokBot (from /cron/grok, a QStash schedule): builds a market snapshot and POSTs it to
 *     the routine's webhook trigger. The Bot answers 200 as soon as a run starts; results come
 *     back separately.
 *  2. The Bot researches X and the web, then calls the Auralis custom connector (mcp.ts):
 *     get_market_snapshot to read prices, submit_report to deliver its analysis and trades.
 *  3. submitReport checks each proposed trade with the same rules as a manual signal and stores it
 *     in shadow_signals. The outcome tracker scores open ones like any signal.
 *
 * Nothing here sends anything to members. Going live is a later, separate decision (agreed rule:
 * 40+ closed shadow trades over 8+ weeks, average above +0.15 R after costs, better than the
 * current engine, and the owner's approval).
 */
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { auditLog, grokReports, shadowSignals, signals } from '../db/schema.js';
import { deliverSignal } from '../emails/deliverSignal.js';
import { deliverSignalSms } from '../sms/deliverSms.js';
import { getGenerator } from '../signals/generator.js';
import type { Deps } from '../deps.js';
import { getSetting, setSetting } from '../lib/settings.js';
import { RejectedSignal, validateTradeLevels } from '../signals/levels.js';
import { isForexClosed, PAIRS } from '../signals/marketData.js';
import { CHASE_R, MARKET_BAND_R, MARKET_VALID_HOURS, orderPlan, PENDING_VALID_HOURS } from '../signals/orders.js';
import { analysePair, qualifyingDirection, scoreSetup } from '../signals/smc.js';
import { getStrategy } from '../signals/strategy.js';

/** A snapshot is reused for this long: the Bot works within minutes of the trigger. */
export const SNAPSHOT_MAX_AGE_MIN = 20;

/**
 * Gold is researched in shadow only (members' engine keeps the 8 forex pairs). The free Twelve
 * Data plan allows 8 symbols a minute and the forex pairs use all 8, so gold is fetched on its own
 * a few minutes earlier (/cron/grok-gold) and reused while its hourly close is current.
 */
export const GOLD = 'XAU/USD';
export const GROK_PAIRS = [...PAIRS, GOLD] as const;
const GOLD_MAX_AGE_MIN = 90;

export interface PairSnapshot {
  pair: string;
  price: number;
  priceTime: string;
  h4Trend: string;
  d1Trend: string;
  /** premium / discount / equilibrium in the 20-day range, with the position 0-100 */
  zone: string | null;
  rangePosition: number | null;
  recentLiquiditySweep: string | null;
  bullishOrderBlocksNearPrice: number;
  bearishOrderBlocksNearPrice: number;
  /** the Auralis engine's own reading */
  engineSetupScore: number;
  engineDirection: 'BUY' | 'SELL' | null;
  engineNote: string;
}

export interface Snapshot {
  at: string;
  marketOpen: boolean;
  pairs: PairSnapshot[];
  /** pairs: the ones a trade may be proposed on right now */
  rules: {
    minRiskReward: number;
    maxEntryDistancePct: number;
    pairs: string[];
    /** true when Grok's best qualifying trade is sent to members */
    live: boolean;
    /** live only: confidence needed, hours between member signals, pairs members get */
    minConfidence: number;
    signalGapHours: number;
    memberPairs: string[];
    /** how each trade is placed and how long it stays valid (src/signals/orders.ts) */
    orders: typeof ORDER_RULES;
  };
}

/** The order rules as the routine reads them in every snapshot. */
export const ORDER_RULES = {
  summary:
    `The order type is set from where the entry sits against the price when the trade is checked: within ${MARKET_BAND_R * 100}% of the stop distance it is a market order, valid for ${MARKET_VALID_HOURS} hour (and no longer valid once price is more than ${CHASE_R * 100}% of the stop distance from the entry); otherwise a limit (price must come back to the entry) or a stop (price must break through to it), valid for ${PENDING_VALID_HOURS} hours of open market. Entry not reached in time: not filled. Take profit or stop loss reached before the entry: cancelled. Choose an entry price is likely to reach within that time.`,
  marketBandOfStop: MARKET_BAND_R,
  marketValidHours: MARKET_VALID_HOURS,
  chaseOfStop: CHASE_R,
  pendingValidMarketHours: PENDING_VALID_HOURS,
  cancelIfTargetOrStopFirst: true
};

/** Prices and the engine's analysis for the 8 pairs. Costs one Twelve Data credit per pair. */
export async function buildSnapshot(deps: Deps): Promise<Snapshot> {
  if (!deps.marketData) throw new Error('market data not configured');
  const now = deps.now();
  const strategy = await getStrategy(deps.db);
  const candles = await deps.marketData.hourly(PAIRS);
  const pairs: PairSnapshot[] = [];
  for (const pair of PAIRS) {
    const p = readPair(pair, candles[pair] ?? []);
    if (p) pairs.push(p);
  }
  const gold = await getSetting<{ at: string; pair: PairSnapshot } | null>(deps.db, 'grok_gold', null);
  if (gold && now.getTime() - new Date(gold.at).getTime() <= GOLD_MAX_AGE_MIN * 60_000) pairs.push(gold.pair);
  const snap: Snapshot = {
    at: now.toISOString(),
    marketOpen: !isForexClosed(now),
    pairs,
    rules: {
      minRiskReward: strategy.minRiskReward,
      maxEntryDistancePct: strategy.maxEntryDistancePct,
      pairs: [...strategy.pairs, ...(pairs.some(p => p.pair === GOLD) ? [GOLD] : [])],
      live: (await getGenerator(deps.db)).generator === 'grok',
      minConfidence: strategy.minConfidence,
      signalGapHours: strategy.signalGapHours,
      memberPairs: strategy.pairs,
      orders: ORDER_RULES
    }
  };
  await setSetting(deps.db, 'grok_snapshot', snap, null, now);
  return snap;
}

function readPair(pair: string, candles: Parameters<typeof analysePair>[1]): PairSnapshot | null {
  const h1 = candles.filter(c => !isForexClosed(c.time));
  if (h1.length < 200) return null;
  const a = analysePair(pair, h1);
  const q = qualifyingDirection(a);
  return {
    pair,
    price: a.price,
    priceTime: a.asOf.toISOString(),
    h4Trend: a.h4.trend,
    d1Trend: a.d1.trend,
    zone: a.pd?.zone ?? null,
    rangePosition: a.pd?.position ?? null,
    recentLiquiditySweep: a.liquidity.recentSweep,
    bullishOrderBlocksNearPrice: a.orderBlocks.bullish.length,
    bearishOrderBlocksNearPrice: a.orderBlocks.bearish.length,
    engineSetupScore: scoreSetup(a),
    engineDirection: q.direction,
    engineNote: q.reason
  };
}

/** Fetches gold on its own (1 credit) and keeps its reading for the next snapshots. */
export async function refreshGold(deps: Deps): Promise<{ outcome: 'done'; price: number } | { outcome: 'skipped' | 'failed'; reason: string }> {
  if (!deps.marketData) return { outcome: 'skipped', reason: 'market data not configured' };
  if (isForexClosed(deps.now())) return { outcome: 'skipped', reason: 'market closed' };
  try {
    const candles = await deps.marketData.hourly([GOLD]);
    const p = readPair(GOLD, candles[GOLD] ?? []);
    if (!p) return { outcome: 'failed', reason: 'not enough gold candles' };
    await setSetting(deps.db, 'grok_gold', { at: deps.now().toISOString(), pair: p }, null, deps.now());
    return { outcome: 'done', price: p.price };
  } catch (err) {
    return { outcome: 'failed', reason: String(err).slice(0, 200) };
  }
}

/** The last snapshot if recent enough, else null. */
export async function recentSnapshot(deps: Deps): Promise<Snapshot | null> {
  const s = await getSetting<Snapshot | null>(deps.db, 'grok_snapshot', null);
  if (!s) return null;
  return deps.now().getTime() - new Date(s.at).getTime() <= SNAPSHOT_MAX_AGE_MIN * 60_000 ? s : null;
}

/** The live jobs use Twelve Data at :05 (signals) and :35 (tracker); the free plan allows 8 a minute. */
export const liveJobMinute = (d: Date) => {
  const m = d.getUTCMinutes();
  return (m >= 3 && m <= 7) || (m >= 33 && m <= 37);
};

/* ---------- the report ---------- */

const pair = z.enum(GROK_PAIRS);
const shortText = (max: number) => z.string().trim().max(max);
const url = z
  .string()
  .trim()
  .max(500)
  .refine(v => /^https?:\/\//i.test(v), 'must be an http(s) link');

export const reportSchema = z.object({
  generatedAt: z.string().max(40).optional(),
  analysis: z
    .array(
      z.object({
        pair,
        bias: z.enum(['up', 'down', 'none']),
        conviction: z.number().min(0).max(100),
        events: z
          .array(z.object({ at: shortText(40).optional(), name: shortText(120), impact: z.enum(['low', 'medium', 'high']).optional() }))
          .max(10)
          .default([]),
        reasons: z.array(shortText(300)).max(8).default([]),
        sources: z.array(z.object({ url, at: shortText(40).optional(), title: shortText(200).optional() })).max(10).default([])
      })
    )
    .max(GROK_PAIRS.length)
    .default([]),
  signals: z
    .array(
      z.object({
        pair,
        direction: z.enum(['BUY', 'SELL']),
        entry: z.number().positive().finite(),
        stopLoss: z.number().positive().finite(),
        takeProfit: z.number().positive().finite(),
        confidence: z.number().int().min(0).max(100).optional(),
        reason: shortText(2000).default('')
      })
    )
    .max(GROK_PAIRS.length)
    .default([])
});
export type GrokReport = z.infer<typeof reportSchema>;

export interface SubmitResult {
  reportId: string;
  accepted: Array<{ pair: string; direction: string; id: string }>;
  rejected: Array<{ pair: string; direction: string; reason: string }>;
  /** Grok is the live generator: the trade sent to members, or why none was */
  live?: { signalId: string; pair: string; direction: string; emails: number; sms: number } | { none: string };
}

/**
 * Stores the analysis and checks each trade like a manual signal: market open, the pair switched
 * on, levels on the right sides, the strategy's minimum R:R, entry within the strategy's distance
 * of the price in the latest snapshot. One open shadow trade per pair at a time.
 */
export async function submitReport(deps: Deps, report: GrokReport): Promise<SubmitResult> {
  const { db } = deps;
  const now = deps.now();
  const strategy = await getStrategy(db);
  let snap = await recentSnapshot(deps);
  if (!snap && report.signals.length && !liveJobMinute(now)) snap = await buildSnapshot(deps).catch(() => null);
  const prices = new Map(snap?.pairs.map(p => [p.pair, p.price]));
  const open = new Set(
    (await db.select({ pair: shadowSignals.pair }).from(shadowSignals).where(eq(shadowSignals.status, 'open'))).map(r => r.pair)
  );

  const generatedAt = report.generatedAt && !Number.isNaN(Date.parse(report.generatedAt)) ? new Date(report.generatedAt) : null;
  const decided = report.signals.map(s => {
    const reject = (reason: string) => ({ s, ok: false as const, reason });
    if (isForexClosed(now)) return reject('The forex market is closed.');
    if (s.pair !== GOLD && !strategy.pairs.includes(s.pair)) return reject(`${s.pair} is switched off in the strategy settings.`);
    if (open.has(s.pair)) return reject(`A shadow trade on ${s.pair} is still open.`);
    let levels: ReturnType<typeof validateTradeLevels>;
    try {
      levels = validateTradeLevels(s, strategy.minRiskReward);
    } catch (err) {
      if (err instanceof RejectedSignal) return reject(err.message);
      throw err;
    }
    const live = prices.get(s.pair);
    if (!live) return reject('No recent price to check the entry against. Call get_market_snapshot, then submit again.');
    const distance = Math.abs(levels.entry - live) / live;
    if (distance > strategy.maxEntryDistancePct / 100) {
      return reject(`Entry ${levels.entry} is ${(distance * 100).toFixed(2)}% from the price ${live}; the limit is ${strategy.maxEntryDistancePct}%.`);
    }
    open.add(s.pair);
    return {
      s,
      ok: true as const,
      check: { livePrice: live, priceAt: snap!.at, distancePct: Math.round(distance * 10000) / 100, riskReward: levels.riskReward, stopLossPips: levels.stopLossPips, takeProfitPips: levels.takeProfitPips, strategyVersion: strategy.version }
    };
  });

  const out = await db.transaction(async tx => {
    const [rep] = await tx
      .insert(grokReports)
      .values({ generatedAt, analysis: report.analysis, proposed: report.signals.length, accepted: decided.filter(d => d.ok).length, createdAt: now })
      .returning({ id: grokReports.id });
    const out: SubmitResult = { reportId: rep!.id, accepted: [], rejected: [] };
    for (const d of decided) {
      const [row] = await tx
        .insert(shadowSignals)
        .values({
          reportId: rep!.id,
          source: 'grok_bot',
          pair: d.s.pair,
          direction: d.s.direction,
          entry: String(d.s.entry),
          stopLoss: String(d.s.stopLoss),
          takeProfit: String(d.s.takeProfit),
          confidence: d.s.confidence ?? null,
          reason: d.s.reason,
          check: d.ok ? d.check : null,
          ...orderPlan(d.s, prices.get(d.s.pair), now),
          status: d.ok ? 'open' : 'rejected',
          rejectReason: d.ok ? null : d.reason,
          createdAt: now
        })
        .returning({ id: shadowSignals.id });
      if (d.ok) out.accepted.push({ pair: d.s.pair, direction: d.s.direction, id: row!.id });
      else out.rejected.push({ pair: d.s.pair, direction: d.s.direction, reason: d.reason });
    }
    await tx.insert(auditLog).values({
      action: 'grok_report',
      details: { reportId: rep!.id, pairsAnalysed: report.analysis.length, proposed: report.signals.length, accepted: out.accepted.length, rejected: out.rejected }
    });
    return out;
  });

  if ((await getGenerator(db)).generator !== 'grok' || !out.accepted.length) return out;
  out.live = await publishLive(deps, out, decided.filter(d => d.ok));
  return out;
}

/**
 * Grok is live: the most confident accepted trade that also meets the member rules is saved as a
 * member signal and delivered like any other. At most one per report; the rest stay in shadow.
 */
async function publishLive(
  deps: Deps,
  out: SubmitResult,
  ok: Array<{ s: GrokReport['signals'][number]; check: Record<string, unknown> }>
): Promise<NonNullable<SubmitResult['live']>> {
  const { db } = deps;
  const now = deps.now();
  const strategy = await getStrategy(db);
  const [recent] = await db
    .select({ at: signals.createdAt })
    .from(signals)
    .where(and(eq(signals.type, 'signal'), sql`${signals.status} <> 'rejected'`, gte(signals.createdAt, new Date(now.getTime() - strategy.signalGapHours * 3600e3))))
    .limit(1);
  if (recent) return { none: `A signal was sent less than ${strategy.signalGapHours} hours ago; these stay in shadow.` };
  const eligible = ok
    .filter(d => (strategy.pairs as string[]).includes(d.s.pair))
    .filter(d => (d.s.confidence ?? 0) >= strategy.minConfidence)
    .sort((a, b) => (b.s.confidence ?? 0) - (a.s.confidence ?? 0));
  const best = eligible[0];
  if (!best) return { none: `No trade had confidence ${strategy.minConfidence} or more on a member pair (gold stays in shadow); these stay in shadow.` };
  const shadowId = out.accepted.find(a => a.pair === best.s.pair)?.id ?? null;
  const [saved] = await db
    .insert(signals)
    .values({
      type: 'signal',
      pair: best.s.pair,
      direction: best.s.direction,
      entry: String(best.s.entry),
      stopLoss: String(best.s.stopLoss),
      takeProfit: String(best.s.takeProfit),
      confidence: Math.min(best.s.confidence ?? 0, strategy.maxShownConfidence),
      insight: best.s.reason.slice(0, 2000),
      generator: 'grok_bot',
      status: 'live',
      ...orderPlan(best.s, Number(best.check.livePrice), now),
      createdAt: now,
      analysis: { grok: true, reportId: out.reportId, shadowId, ...best.check }
    })
    .returning({ id: signals.id });
  const delivery = await deliverSignal(deps, saved!.id);
  const sms = await deliverSignalSms(deps, saved!.id);
  await db.insert(auditLog).values({
    action: 'grok_signal',
    details: { signalId: saved!.id, reportId: out.reportId, pair: best.s.pair, direction: best.s.direction, emails: delivery.sent, emailFailed: delivery.failed, sms: sms.sent, smsFailed: sms.failed }
  });
  if (delivery.failed) await deps.alert('signal_email_failed', `${delivery.failed} emails of a Grok signal failed to send`, { ...delivery });
  if (sms.failed) await deps.alert('signal_sms_failed', `${sms.failed} SMS of a Grok signal failed: ${sms.error ?? 'unknown error'}`, { ...sms });
  return { signalId: saved!.id, pair: best.s.pair, direction: best.s.direction, emails: delivery.sent, sms: sms.sent };
}

/* ---------- starting the routine ---------- */

export type TriggerResult =
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; stage: 'snapshot' | 'webhook'; reason: string; status?: number }
  | { outcome: 'started'; status: number; pairs: number };

export async function triggerGrokBot(deps: Deps): Promise<TriggerResult> {
  const { webhookUrl, webhookKey, connectorToken } = deps.grok ?? {};
  const now = deps.now();
  const result = await (async (): Promise<TriggerResult> => {
    if (!webhookUrl || !webhookKey) return { outcome: 'skipped', reason: 'webhook not configured' };
    if (!connectorToken) return { outcome: 'skipped', reason: 'connector token not configured: the Bot could not report back' };
    if (isForexClosed(now)) return { outcome: 'skipped', reason: 'forex market closed' };
    let snapshot: Snapshot;
    try {
      snapshot = await buildSnapshot(deps);
    } catch (err) {
      return { outcome: 'failed', stage: 'snapshot', reason: String(err).slice(0, 300) };
    }
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${webhookKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: 'auralis_fx_research',
          instructions:
            'Research the pairs below, including gold (XAU/USD) when present (news and X posts from the last 24 hours, high-impact events in the next 24 hours), then call the Auralis tool submit_report once. Entry within rules.maxEntryDistancePct of the price, reward at least rules.minRiskReward times the risk (aim for 2 or more). Each trade becomes a market, limit or stop order with a time limit (rules.orders): pick an entry price is likely to reach in that time, before the take profit or stop loss. Propose a trade only when news and structure agree.',
          snapshot
        }),
        signal: AbortSignal.timeout(15_000)
      });
      if (!res.ok) return { outcome: 'failed', stage: 'webhook', status: res.status, reason: (await res.text().catch(() => '')).slice(0, 200) };
      return { outcome: 'started', status: res.status, pairs: snapshot.pairs.length };
    } catch (err) {
      return { outcome: 'failed', stage: 'webhook', reason: String(err).slice(0, 300) };
    }
  })();
  await deps.db.insert(auditLog).values({ action: 'grok_trigger', details: result });
  if (result.outcome === 'failed') {
    await deps.alert('grok_trigger_failed', `Grok Bot routine could not be started (${result.stage})`, { ...result });
  }
  return result;
}

/** Open shadow trades, for the outcome tracker. */
/**
 * Research trades still to score: open ones, and rejected ones whose levels make a trade (to show
 * what would have happened). Rejected ones from before the hourly candles reach are left out.
 */
export async function openShadowSignals(deps: Deps) {
  const since = new Date(deps.now().getTime() - 80 * 864e5);
  const rows = await deps.db
    .select()
    .from(shadowSignals)
    .where(and(inArray(shadowSignals.status, ['open', 'rejected']), isNull(shadowSignals.result), gte(shadowSignals.createdAt, since)));
  return rows
    .map(r => ({
      id: r.id,
      pair: r.pair,
      direction: r.direction as 'BUY' | 'SELL',
      entry: Number(r.entry),
      stopLoss: Number(r.stopLoss),
      takeProfit: Number(r.takeProfit),
      createdAt: r.createdAt,
      validUntil: r.validUntil,
      status: r.status,
      hasOrder: r.orderType !== null
    }))
    .filter(r => {
      try {
        validateTradeLevels(r, 0);
        return true;
      } catch {
        return false;
      }
    });
}

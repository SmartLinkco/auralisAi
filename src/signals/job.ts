/**
 * P1-08 signal job: the SMC generator from SignalGenerator.gs, running on real data and Neon.
 *
 *  1. one run at a time; at most one SMC signal per 4 hours (as in Apps Script)
 *  2. not while forex is closed (Fri 21:00 - Sun 22:00 UTC); real hourly candles for 8 pairs
 *     from Twelve Data, weekend quotes removed; pairs whose data is over 3 hours old are skipped
 *  3. SMC analysis per pair; only setups with a direction the rules allow are scored (see
 *     qualifyingDirection), and the best must score >= 60
 *  4. Gemini proposes a trade (or declines)
 *  5. the proposal must be for that pair, have valid SL/TP with R:R >= 1, enter within 0.3% of
 *     the live price, and reach 85 confidence with 3+ confluence factors after re-checking
 *  6. saved to Neon and emailed through deliverSignal()
 *
 * When nothing is published, subscribers get one educational tip, at most once a day and only if
 * nothing else went out that day. (Apps Script sent a random tip on every run without a setup.)
 */
import { and, eq, gte, sql } from 'drizzle-orm';
import { auditLog, signals } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { deliverSignal, type DeliveryResult } from '../emails/deliverSignal.js';
import { deliverSignalSms, type SmsDeliveryResult } from '../sms/deliverSms.js';
import { RejectedSignal, validateTradeLevels } from './levels.js';
import { isForexClosed } from './marketData.js';
import { getStrategy } from './strategy.js';
import { analysePair, confirmSetup, qualifyingDirection, scoreSetup, type PairAnalysis } from './smc.js';
import { getGenerator } from './generator.js';
import { orderPlan } from './orders.js';
import { TIPS } from './tips.js';

export const MAX_DATA_AGE_HOURS = 3;
const MIN_CANDLES = 200;

export type JobResult =
  | { outcome: 'not_configured' | 'locked' | 'recent_signal' }
  /** the Grok Bot is the live generator (Strategy): this job publishes nothing */
  | { outcome: 'grok_live' }
  | { outcome: 'failed'; stage: 'market_data' | 'ai'; reason: string }
  | {
      outcome: 'would_publish';
      pair: string;
      direction: string;
      confidence: number;
      entry: number;
      stopLoss: number;
      takeProfit: number;
      riskReward: string;
      /** verified in code */
      factors: string[];
      /** the AI's own reasons, for reference only */
      aiFactors: string[];
      rawConfidence: number;
      insight: string;
      scores: Record<string, number>;
    }
  | {
      outcome: 'published';
      signalId: string;
      pair: string;
      direction: string;
      confidence: number;
      delivery: DeliveryResult;
      sms: SmsDeliveryResult;
    }
  | {
      outcome: 'market_closed' | 'no_setup' | 'ai_declined' | 'rejected';
      reason?: string;
      tip: { signalId: string; title: string; delivery: DeliveryResult } | null;
      scores?: Record<string, number>;
    };

/**
 * dryRun: the same analysis and checks on live data, but nothing is written or emailed (no lock,
 * no signal, no tip, no audit row). Used by scripts/signal-dry-run.ts.
 */
export async function runSignalJob(
  deps: Deps,
  opts: { dryRun?: boolean; /** dry runs only: analyse even while forex is closed */ ignoreMarketHours?: boolean } = {}
): Promise<JobResult> {
  const { db, marketData, ai } = deps;
  const dryRun = opts.dryRun ?? false;
  if (!marketData || !ai) return { outcome: 'not_configured' };

  if (!dryRun && (await getGenerator(db)).generator === 'grok') {
    await db.insert(auditLog).values({ action: 'signal_job', details: { outcome: 'grok_live' } });
    return { outcome: 'grok_live' };
  }

  if (!dryRun) {
    const lock = await deps.limiter.hit('lock:signal-job', 1, 600);
    if (!lock.allowed) return { outcome: 'locked' };
  }

  const now = deps.now();
  const strategy = await getStrategy(db);
  const result = await run();
  if (!dryRun) {
    await db.insert(auditLog).values({ action: 'signal_job', details: { ...summarise(result), strategyVersion: strategy.version } });
    if (result.outcome === 'failed') {
      await deps.alert(`signal_job_${result.stage}`, `Signal job failed at ${result.stage}`, { reason: result.reason });
    }
    const delivery = result.outcome === 'published' ? result.delivery : 'tip' in result ? result.tip?.delivery : undefined;
    if (delivery?.failed) {
      await deps.alert('signal_email_failed', `${delivery.failed} signal emails failed to send`, { ...delivery });
    }
    if (result.outcome === 'published' && result.sms.failed) {
      await deps.alert('signal_sms_failed', `${result.sms.failed} signal SMS failed: ${result.sms.error ?? 'unknown error'}`, { ...result.sms });
    }
  }
  return result;

  async function run(): Promise<JobResult> {
    const [recent] = await db
      .select({ id: signals.id })
      .from(signals)
      .where(
        and(
          eq(signals.generator, 'smc'),
          eq(signals.type, 'signal'),
          gte(signals.createdAt, new Date(now.getTime() - strategy.signalGapHours * 3600e3))
        )
      )
      .limit(1);
    if (recent) return { outcome: 'recent_signal' };
    if (isForexClosed(now) && !(dryRun && opts.ignoreMarketHours)) return noSignal('market_closed', 'weekend');

    let candles: Awaited<ReturnType<NonNullable<Deps['marketData']>['hourly']>>;
    try {
      candles = await marketData!.hourly(strategy.pairs);
    } catch (err) {
      return { outcome: 'failed', stage: 'market_data', reason: String(err).slice(0, 300) };
    }
    const fresh: PairAnalysis[] = [];
    for (const [pair, all] of Object.entries(candles)) {
      const h1 = all.filter(c => !isForexClosed(c.time)); // weekend quotes would distort H4/D1
      if (h1.length < MIN_CANDLES) continue;
      if (!h1.length) continue;
      const age = now.getTime() - h1[0]!.time.getTime();
      if (age > MAX_DATA_AGE_HOURS * 3600e3 && !(dryRun && opts.ignoreMarketHours)) continue;
      fresh.push(analysePair(pair, h1));
    }
    if (!fresh.length) return noSignal('market_closed');

    const scores = Object.fromEntries(fresh.map(a => [a.pair, scoreSetup(a)]));
    const best = fresh.reduce((a, b) => (scores[b.pair]! > scores[a.pair]! ? b : a));
    if (scores[best.pair]! < strategy.minSetupScore) return noSignal('no_setup', undefined, scores);

    let proposal: Awaited<ReturnType<NonNullable<Deps['ai']>['propose']>>;
    try {
      proposal = await ai!.propose(best);
    } catch (err) {
      return { outcome: 'failed', stage: 'ai', reason: String(err).slice(0, 300) };
    }
    if (!proposal) return noSignal('ai_declined', undefined, scores);

    try {
      if (String(proposal.pair).toUpperCase() !== best.pair) {
        throw new RejectedSignal(`asked about ${best.pair}, got ${proposal.pair}`);
      }
      const levels = validateTradeLevels(proposal, strategy.minRiskReward);
      const allowed = qualifyingDirection(best).direction;
      if (levels.direction !== allowed) {
        throw new RejectedSignal(`${levels.direction} is against the setup (only ${allowed} qualifies)`);
      }
      const distance = Math.abs(levels.entry - best.price) / best.price;
      if (distance > strategy.maxEntryDistancePct / 100) {
        throw new RejectedSignal(`entry ${levels.entry} is ${(distance * 100).toFixed(2)}% from price ${best.price}`);
      }
      const check = confirmSetup(best, {
        direction: levels.direction,
        entry: levels.entry,
        ratio: levels.ratio,
        confidence: Number(proposal.confidence) || 0
      }, strategy);
      const aiFactors = Array.isArray(proposal.smcFactors) ? proposal.smcFactors.map(String).slice(0, 10) : [];
      if (!check.validated) {
        throw new RejectedSignal(
          `confidence ${check.rawConfidence} with ${check.factors.length} verified factors (${check.factors.join(', ') || 'none'}) is below ${strategy.minConfidence} / ${strategy.minFactors}`
        );
      }

      if (dryRun) {
        return {
          outcome: 'would_publish',
          pair: levels.pair,
          direction: levels.direction,
          confidence: check.confidence,
          entry: levels.entry,
          stopLoss: levels.stopLoss,
          takeProfit: levels.takeProfit,
          riskReward: levels.riskReward,
          factors: check.factors,
          aiFactors,
          rawConfidence: check.rawConfidence,
          insight: String(proposal.insight ?? ''),
          scores
        };
      }
      const [saved] = await db
        .insert(signals)
        .values({
          type: 'signal',
          pair: levels.pair,
          direction: levels.direction,
          entry: String(levels.entry),
          stopLoss: String(levels.stopLoss),
          takeProfit: String(levels.takeProfit),
          confidence: check.confidence,
          insight: String(proposal.insight ?? '').slice(0, 2000),
          generator: 'smc',
          status: 'live',
          ...orderPlan(levels, best.price, now),
          createdAt: now,
          analysis: {
            model: ai!.model,
            dataTo: best.asOf.toISOString(),
            price: best.price,
            setupScore: scores[best.pair],
            factors: check.factors,
            aiFactors,
            rawConfidence: check.rawConfidence,
            riskReward: levels.riskReward,
            stopLossPips: levels.stopLossPips,
            takeProfitPips: levels.takeProfitPips,
            aiConfidence: proposal.confidence,
            strategyVersion: strategy.version
          }
        })
        .returning({ id: signals.id });
      const delivery = await deliverSignal(deps, saved!.id);
      const sms = await deliverSignalSms(deps, saved!.id);
      return {
        outcome: 'published',
        signalId: saved!.id,
        pair: levels.pair,
        direction: levels.direction,
        confidence: check.confidence,
        delivery,
        sms
      };
    } catch (err) {
      if (!(err instanceof RejectedSignal)) throw err;
      return noSignal('rejected', err.message, scores);
    }
  }

  async function noSignal(
    outcome: 'market_closed' | 'no_setup' | 'ai_declined' | 'rejected',
    reason?: string,
    scores?: Record<string, number>
  ): Promise<JobResult> {
    return { outcome, reason, scores, tip: dryRun ? null : await maybeTip() };
  }

  /** One tip a day, only when nothing else was sent that day; rotates through the library. */
  async function maybeTip() {
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const [today] = await db.select({ id: signals.id }).from(signals).where(gte(signals.createdAt, dayStart)).limit(1);
    if (today) return null;
    const tip = TIPS[Math.floor(dayStart.getTime() / 864e5) % TIPS.length]!;
    const [saved] = await db
      .insert(signals)
      .values({
        type: 'tip',
        title: tip.title,
        insight: `${tip.insight}\n\n${tip.keyPoints.map(p => `• ${p}`).join('\n')}`,
        generator: 'tips_v1',
        status: 'educational',
        createdAt: now
      })
      .returning({ id: signals.id });
    return { signalId: saved!.id, title: tip.title, delivery: await deliverSignal(deps, saved!.id) };
  }
}

function summarise(r: JobResult) {
  const { outcome } = r;
  if (outcome === 'published')
    return { outcome, signalId: r.signalId, pair: r.pair, confidence: r.confidence, sent: r.delivery.sent, smsSent: r.sms.sent, smsFailed: r.sms.failed };
  if (outcome === 'would_publish') return { outcome, pair: r.pair };
  if (outcome === 'failed') return { outcome, stage: r.stage, reason: r.reason };
  if ('tip' in r) return { outcome, reason: r.reason ?? null, scores: r.scores ?? null, tip: r.tip?.title ?? null };
  return { outcome };
}

/** For the admin view: count of jobs by outcome over the last day. */
export const recentJobOutcomes = (deps: Deps) =>
  deps.db
    .select({ outcome: sql<string>`${auditLog.details}->>'outcome'`, n: sql<number>`count(*)::int` })
    .from(auditLog)
    .where(and(eq(auditLog.action, 'signal_job'), gte(auditLog.createdAt, new Date(deps.now().getTime() - 864e5))))
    .groupBy(sql`1`);

/**
 * P1-08 signal job: the SMC generator from SignalGenerator.gs, running on real data and Neon.
 *
 *  1. one run at a time; at most one SMC signal per 4 hours (as in Apps Script)
 *  2. real hourly candles for 8 pairs from Twelve Data; pairs whose data is older than 3 hours
 *     are skipped (market closed, weekends)
 *  3. SMC analysis per pair, best setup must score >= 60
 *  4. Gemini proposes a trade (or declines)
 *  5. the proposal must be for that pair, have valid SL/TP with R:R >= 1, enter within 0.3% of
 *     the live price, and reach 85 confidence with 3+ confluence factors after re-checking
 *  6. saved to Neon and emailed through deliverSignal()
 *
 * When nothing is published, subscribers get one educational tip, at most once a day and only if
 * nothing else went out that day. (Apps Script sent a random tip on every run without a setup.)
 */
import { and, eq, gte, sql } from 'drizzle-orm';
import { auditLog, signals } from '../db/schema';
import type { Deps } from '../deps';
import { deliverSignal, type DeliveryResult } from '../emails/deliverSignal';
import { RejectedSignal, validateTradeLevels } from './levels';
import { PAIRS } from './marketData';
import { analysePair, confirmSetup, MIN_SETUP_SCORE, scoreSetup, type PairAnalysis } from './smc';
import { TIPS } from './tips';

export const SIGNAL_GAP_HOURS = 4;
export const MAX_DATA_AGE_HOURS = 3;
export const MAX_ENTRY_DISTANCE = 0.003;
const MIN_CANDLES = 200;

export type JobResult =
  | { outcome: 'not_configured' | 'locked' | 'recent_signal' }
  | { outcome: 'published'; signalId: string; pair: string; direction: string; confidence: number; delivery: DeliveryResult }
  | {
      outcome: 'market_closed' | 'no_setup' | 'ai_declined' | 'rejected';
      reason?: string;
      tip: { signalId: string; title: string; delivery: DeliveryResult } | null;
      scores?: Record<string, number>;
    };

export async function runSignalJob(deps: Deps): Promise<JobResult> {
  const { db, marketData, ai } = deps;
  if (!marketData || !ai) return { outcome: 'not_configured' };

  const lock = await deps.limiter.hit('lock:signal-job', 1, 600);
  if (!lock.allowed) return { outcome: 'locked' };

  const now = deps.now();
  const result = await run();
  await db.insert(auditLog).values({ action: 'signal_job', details: summarise(result) });
  return result;

  async function run(): Promise<JobResult> {
    const [recent] = await db
      .select({ id: signals.id })
      .from(signals)
      .where(
        and(
          eq(signals.generator, 'smc'),
          eq(signals.type, 'signal'),
          gte(signals.createdAt, new Date(now.getTime() - SIGNAL_GAP_HOURS * 3600e3))
        )
      )
      .limit(1);
    if (recent) return { outcome: 'recent_signal' };

    const candles = await marketData!.hourly(PAIRS);
    const fresh: PairAnalysis[] = [];
    for (const [pair, h1] of Object.entries(candles)) {
      if (h1.length < MIN_CANDLES) continue;
      if (now.getTime() - h1[0]!.time.getTime() > MAX_DATA_AGE_HOURS * 3600e3) continue;
      fresh.push(analysePair(pair, h1));
    }
    if (!fresh.length) return noSignal('market_closed');

    const scores = Object.fromEntries(fresh.map(a => [a.pair, scoreSetup(a)]));
    const best = fresh.reduce((a, b) => (scores[b.pair]! > scores[a.pair]! ? b : a));
    if (scores[best.pair]! < MIN_SETUP_SCORE) return noSignal('no_setup', undefined, scores);

    const proposal = await ai!.propose(best);
    if (!proposal) return noSignal('ai_declined', undefined, scores);

    try {
      if (String(proposal.pair).toUpperCase() !== best.pair) {
        throw new RejectedSignal(`asked about ${best.pair}, got ${proposal.pair}`);
      }
      const levels = validateTradeLevels(proposal);
      const distance = Math.abs(levels.entry - best.price) / best.price;
      if (distance > MAX_ENTRY_DISTANCE) {
        throw new RejectedSignal(`entry ${levels.entry} is ${(distance * 100).toFixed(2)}% from price ${best.price}`);
      }
      const check = confirmSetup(best, {
        direction: levels.direction,
        entry: levels.entry,
        ratio: levels.ratio,
        confidence: Number(proposal.confidence) || 0,
        factors: Array.isArray(proposal.smcFactors) ? proposal.smcFactors.map(String).slice(0, 10) : []
      });
      if (!check.validated) {
        throw new RejectedSignal(`confidence ${check.confidence} with ${check.factors.length} factors is below 85 / 3`);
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
          createdAt: now,
          analysis: {
            model: ai!.model,
            dataTo: best.asOf.toISOString(),
            price: best.price,
            setupScore: scores[best.pair],
            factors: check.factors,
            riskReward: levels.riskReward,
            stopLossPips: levels.stopLossPips,
            takeProfitPips: levels.takeProfitPips,
            aiConfidence: proposal.confidence
          }
        })
        .returning({ id: signals.id });
      const delivery = await deliverSignal(deps, saved!.id);
      return {
        outcome: 'published',
        signalId: saved!.id,
        pair: levels.pair,
        direction: levels.direction,
        confidence: check.confidence,
        delivery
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
    return { outcome, reason, scores, tip: await maybeTip() };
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
  if (outcome === 'published') return { outcome, signalId: r.signalId, pair: r.pair, confidence: r.confidence, sent: r.delivery.sent };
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

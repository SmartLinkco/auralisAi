/**
 * P5-08 strategy settings: the thresholds the signal job applies, editable from the admin.
 *
 * Defaults are the values the job shipped with (owner decisions of 2026-12-05). Every setting has
 * hard bounds here in code, so no admin edit, typo or bad row can publish weak signals: a stored
 * value outside the bounds is ignored and the default used instead. Each saved change bumps the
 * version, which the job records on every signal it publishes.
 */
import { z } from 'zod';
import type { Db } from '../deps.js';
import { getSetting } from '../lib/settings.js';
import { PAIRS } from './marketData.js';

export interface Strategy {
  version: number;
  /** pairs the hourly job analyses */
  pairs: string[];
  /** best pair's setup score needed before the AI is asked */
  minSetupScore: number;
  /** confidence (after the code's own adjustments) needed to publish */
  minConfidence: number;
  /** data-verified factors needed (of 4: structure, zone, sweep, order block) */
  minFactors: number;
  /** reward / risk at least this */
  minRiskReward: number;
  /** entry at most this % from the live price */
  maxEntryDistancePct: number;
  /** highest confidence shown to members */
  maxShownConfidence: number;
  /** no new pipeline signal within this many hours of the last one */
  signalGapHours: number;
}

export const STRATEGY_DEFAULTS: Strategy = {
  version: 0,
  pairs: [...PAIRS],
  minSetupScore: 60,
  minConfidence: 85,
  minFactors: 3,
  minRiskReward: 1,
  maxEntryDistancePct: 0.3,
  maxShownConfidence: 95,
  signalGapHours: 4
};

/** Hard limits. Lower bounds protect members; upper bounds keep the job from going silent forever. */
export const STRATEGY_BOUNDS = {
  minSetupScore: { min: 40, max: 90, step: 1 },
  minConfidence: { min: 70, max: 95, step: 1 },
  minFactors: { min: 2, max: 4, step: 1 },
  minRiskReward: { min: 1, max: 5, step: 0.1 },
  maxEntryDistancePct: { min: 0.05, max: 0.5, step: 0.05 },
  maxShownConfidence: { min: 80, max: 95, step: 1 },
  signalGapHours: { min: 1, max: 24, step: 1 }
} as const;

const bounded = (k: keyof typeof STRATEGY_BOUNDS) => z.number().min(STRATEGY_BOUNDS[k].min).max(STRATEGY_BOUNDS[k].max);

export const strategySchema = z
  .object({
    pairs: z.array(z.enum(PAIRS)).min(1, 'Keep at least one pair on').max(PAIRS.length),
    minSetupScore: bounded('minSetupScore'),
    minConfidence: bounded('minConfidence').int(),
    minFactors: bounded('minFactors').int(),
    minRiskReward: bounded('minRiskReward'),
    maxEntryDistancePct: bounded('maxEntryDistancePct'),
    maxShownConfidence: bounded('maxShownConfidence').int(),
    signalGapHours: bounded('signalGapHours').int()
  })
  .strict();

export type StrategyInput = z.infer<typeof strategySchema>;

/** The strategy in force. Anything stored that fails the bounds falls back to the defaults. */
export async function getStrategy(db: Db): Promise<Strategy> {
  const stored = await getSetting<(StrategyInput & { version: number }) | null>(db, 'strategy', null);
  if (!stored) return STRATEGY_DEFAULTS;
  const { version, ...rest } = stored;
  const ok = strategySchema.safeParse(rest);
  if (!ok.success) return STRATEGY_DEFAULTS;
  return { version: Number(version) || 0, ...ok.data, pairs: PAIRS.filter(p => ok.data.pairs.includes(p)) };
}

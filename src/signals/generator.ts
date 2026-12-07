/**
 * Which generator sends trade signals to members: the hourly engine (default) or the Grok Bot.
 * Only one at a time; the other keeps running in shadow so the two can be compared:
 *  - engine live: Grok's trades are recorded in shadow_signals (and scored), as before
 *  - grok live: the hourly job publishes nothing; Grok's trades that pass the live rules are
 *    saved as member signals (generator 'grok_bot') and delivered by email and SMS
 * Changed by the Owner only, from Strategy, with step-up and a reason.
 */
import { and, eq } from 'drizzle-orm';
import { shadowSignals } from '../db/schema.js';
import type { Db } from '../deps.js';
import { getSetting } from '../lib/settings.js';

export type GeneratorId = 'engine' | 'grok';

export interface GeneratorSetting {
  generator: GeneratorId;
  changedAt: string | null;
  reason: string | null;
}

export const GENERATOR_DEFAULT: GeneratorSetting = { generator: 'engine', changedAt: null, reason: null };

export async function getGenerator(db: Db): Promise<GeneratorSetting> {
  const s = await getSetting<GeneratorSetting | null>(db, 'signal_generator', null);
  return s && (s.generator === 'engine' || s.generator === 'grok') ? s : GENERATOR_DEFAULT;
}

/** The agreed bar before Grok goes live: shown next to the switch, not enforced. */
export const GROK_READY = { minTrades: 40, minWeeks: 8, minAvgR: 0.15 };

/**
 * Grok's shadow results in R (risk units): +R:R for a take profit, -1 for a stop, the part
 * of the risk at expiry; not filled and cancelled trades don't count. Before costs.
 */
export async function grokShadowStats(db: Db, now: Date) {
  const rows = await db.select().from(shadowSignals).where(and(eq(shadowSignals.status, 'closed')));
  const rs: number[] = [];
  let first: Date | null = null;
  for (const r of rows) {
    if (!r.result || r.result === 'not_filled' || r.result === 'cancelled') continue;
    const entry = Number(r.entry), stop = Number(r.stopLoss), tp = Number(r.takeProfit);
    const risk = Math.abs(entry - stop);
    if (!risk) continue;
    const R =
      r.result === 'tp_hit'
        ? Math.abs(tp - entry) / risk
        : r.result === 'sl_hit'
          ? -1
          : r.exitPrice === null
            ? 0
            : ((Number(r.exitPrice) - entry) * (r.direction === 'BUY' ? 1 : -1)) / risk;
    rs.push(R);
    if (!first || r.createdAt < first) first = r.createdAt;
  }
  const n = rs.length;
  const avgR = n ? Math.round((rs.reduce((a, b) => a + b, 0) / n) * 100) / 100 : null;
  const weeks = first ? Math.floor((now.getTime() - first.getTime()) / (7 * 864e5)) : 0;
  return {
    closedTrades: n,
    wins: rs.filter(r => r > 0).length,
    avgR,
    weeks,
    meetsBar: n >= GROK_READY.minTrades && weeks >= GROK_READY.minWeeks && avgR !== null && avgR > GROK_READY.minAvgR
  };
}

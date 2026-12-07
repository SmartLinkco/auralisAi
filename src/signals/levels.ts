/** Trade-level checks, ported from SignalGenerator.gs (calculatePips, validateTradeLevels). */

export const MIN_RISK_REWARD = 1;

export function calculatePips(pair: string, a: number, b: number) {
  const diff = Math.abs(a - b);
  if (pair.includes('XAU')) return Math.round(diff / 0.01);
  if (pair.includes('JPY')) return Math.round(diff * 100);
  return Math.round(diff * 10000);
}

export interface TradeLevels {
  pair: string;
  direction: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  takeProfit: number;
  stopLossPips: number;
  takeProfitPips: number;
  /** reward / risk, computed from the prices (never the AI's own claim) */
  ratio: number;
  riskReward: string;
}

export class RejectedSignal extends Error {}

export function validateTradeLevels(s: {
  pair?: unknown;
  direction?: unknown;
  entry?: unknown;
  stopLoss?: unknown;
  takeProfit?: unknown;
}, minRiskReward = MIN_RISK_REWARD): TradeLevels {
  const pair = String(s.pair ?? '').trim().toUpperCase();
  const direction = String(s.direction ?? '').trim().toUpperCase();
  const entry = Number(s.entry);
  const stopLoss = Number(s.stopLoss);
  const takeProfit = Number(s.takeProfit);

  if (!pair) throw new RejectedSignal('missing pair');
  if (direction !== 'BUY' && direction !== 'SELL') throw new RejectedSignal('direction must be BUY or SELL');
  for (const [name, v] of [['entry', entry], ['stop loss', stopLoss], ['take profit', takeProfit]] as const) {
    if (!Number.isFinite(v) || v <= 0) throw new RejectedSignal(`invalid ${name}`);
  }
  const sidesOk = direction === 'BUY' ? stopLoss < entry && entry < takeProfit : takeProfit < entry && entry < stopLoss;
  if (!sidesOk) {
    throw new RejectedSignal(
      `${direction} needs ${direction === 'BUY' ? 'SL < entry < TP' : 'TP < entry < SL'} (got SL ${stopLoss}, entry ${entry}, TP ${takeProfit})`
    );
  }
  const ratio = Math.abs(takeProfit - entry) / Math.abs(entry - stopLoss);
  if (ratio < minRiskReward) {
    throw new RejectedSignal(`risk:reward 1:${ratio.toFixed(2)} is below 1:${minRiskReward}`);
  }
  return {
    pair,
    direction,
    entry,
    stopLoss,
    takeProfit,
    stopLossPips: calculatePips(pair, entry, stopLoss),
    takeProfitPips: calculatePips(pair, entry, takeProfit),
    ratio,
    riskReward: `1:${Math.round(ratio * 10) / 10}`
  };
}

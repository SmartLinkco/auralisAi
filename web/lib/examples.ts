/** Example signals for the marketing pages. Not real signals, and labelled as such wherever shown. */
export interface ShownSignal {
  pair: string;
  direction: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  takeProfit: number;
  confidence: number;
  riskReward: number;
  time: string;
  reasons: string[];
}

export const EXAMPLES: ShownSignal[] = [
  { pair: 'EUR/JPY', direction: 'SELL', entry: 174.076, stopLoss: 174.16, takeProfit: 173.467, confidence: 92, riskReward: 7.2, time: '08:05', reasons: ['Structure aligned', 'Premium zone', 'At order block'] },
  { pair: 'GBP/USD', direction: 'BUY', entry: 1.27415, stopLoss: 1.2718, takeProfit: 1.2799, confidence: 88, riskReward: 2.4, time: '07:05', reasons: ['Structure aligned', 'Discount zone', 'Liquidity sweep'] },
  { pair: 'USD/JPY', direction: 'SELL', entry: 151.842, stopLoss: 152.21, takeProfit: 150.93, confidence: 90, riskReward: 2.5, time: '05:05', reasons: ['Structure aligned', 'Liquidity sweep', 'At order block'] },
  { pair: 'AUD/USD', direction: 'BUY', entry: 0.65872, stopLoss: 0.6569, takeProfit: 0.6633, confidence: 86, riskReward: 2.5, time: '03:05', reasons: ['Structure aligned', 'Discount zone', 'At order block'] }
];

/** The exact text Premium members get by SMS (same format as src/sms/deliverSms.ts). */
export function smsText(x: ShownSignal) {
  return `Auralis ${x.direction} ${x.pair} @${x.entry} SL ${x.stopLoss} TP ${x.takeProfit} Conf ${x.confidence}%. Not advice; trade at your own risk.`;
}


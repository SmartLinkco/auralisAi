/** Research trades (Premium): ideas tracked against real prices, never sent as signals. */
import { call } from './api';

export interface ResearchTrade {
  id: string;
  timestamp: string;
  pair: string;
  direction: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  takeProfit: number;
  confidence: number | null;
  note: string;
  status: 'open' | 'closed';
  result: 'tp_hit' | 'sl_hit' | 'expired' | 'cancelled' | 'not_filled' | null;
  pips: number | null;
  /** result in units of risk (+2 = twice the stop distance gained) */
  r: number | null;
  closedAt: string | null;
}

export interface ResearchStats {
  open: number;
  closed: number;
  takeProfit: number;
  stopLoss: number;
  otherClosed: number;
  winRate: number | null;
  netR: number;
  since: string | null;
}

export type ResearchState = { premium: false } | { premium: true; stats: ResearchStats; trades: ResearchTrade[] };

export const researchApi = {
  get: () => call<ResearchState>('/research')
};

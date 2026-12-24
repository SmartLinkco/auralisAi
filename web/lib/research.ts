/** Research trades (Premium): ideas tracked against real prices, never sent as signals. */
import { call, type OrderStatus, type OrderType } from './api';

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
  status: 'open' | 'closed' | 'rejected';
  orderType: OrderType | null;
  validUntil: string | null;
  /** while it has no result: still valid to place? */
  order: OrderStatus | null;
  checkedAt: string | null;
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

export interface RejectedTrade extends ResearchTrade {
  /** why the checks stopped it, in plain words */
  why: string;
  /** its levels make a trade, so it is followed against prices */
  scoreable: boolean;
}

export type ResearchState =
  | { premium: false }
  | {
      premium: true;
      stats: ResearchStats;
      trades: ResearchTrade[];
      rejectedStats: Omit<ResearchStats, 'open' | 'since'> & { total: number };
      rejected: RejectedTrade[];
    };

export const researchApi = {
  get: () => call<ResearchState>('/research')
};

/** Auto-trading (Premium): the member's connected MT5 accounts and what the EA did with each signal. */
import { call } from './api';

export const AUTO_PAIRS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'GBP/JPY', 'AUD/USD', 'USD/CAD', 'EUR/JPY', 'AUD/JPY'] as const;

export interface AutoSettings {
  pairs: string[];
  minConfidence: number;
  sizing: 'risk' | 'fixed';
  riskPct: number;
  lots: number;
  maxOpenTrades: number;
  maxDailyLossPct: number;
  entry: 'pending' | 'market';
  maxSlippagePips: number;
  breakeven: boolean;
  closeOnSignalEnd: boolean;
}

export interface TradingAccount {
  id: string;
  label: string;
  platform: 'mt5';
  keyPrefix: string;
  enabled: boolean;
  consented: boolean;
  settings: AutoSettings;
  broker: string | null;
  server: string | null;
  login: string | null;
  accountType: 'demo' | 'real' | 'contest' | null;
  currency: string | null;
  balance: number | null;
  equity: number | null;
  eaVersion: string | null;
  /** the key only works for the MT5 account above (login and server) */
  locked: boolean;
  /** the last other MT5 account that tried this key and was refused */
  refused: { login: string | null; server: string | null; at: string } | null;
  lastSeenAt: string | null;
  online: boolean;
  createdAt: string;
}

export type ExecutionStatus = 'sent' | 'placed' | 'filled' | 'skipped' | 'failed' | 'closed' | 'cancelled';

export interface Execution {
  id: string;
  accountId: string;
  signalId: string;
  pair: string | null;
  direction: 'BUY' | 'SELL' | null;
  status: ExecutionStatus;
  reason: string | null;
  ticket: string | null;
  lots: number | null;
  price: number | null;
  profit: number | null;
  at: string;
  updatedAt: string;
}

export interface AutoState {
  premium: boolean;
  paused: boolean;
  maxAccounts: number;
  defaults: AutoSettings;
  eaVersion: string;
  apiUrl: string;
  accounts: TradingAccount[];
  executions: Execution[];
}

export const EXECUTION_LABEL: Record<ExecutionStatus, string> = {
  sent: 'Sent to the EA',
  placed: 'Pending order',
  filled: 'Open',
  skipped: 'Skipped',
  failed: 'Failed',
  closed: 'Closed',
  cancelled: 'Cancelled'
};

export const EA_DOWNLOAD = '/downloads/AuralisAutoTrader.mq5';

export const autoApi = {
  state: () => call<AutoState>('/autotrade'),
  connect: (label: string) => call<{ account: TradingAccount; key: string }>('/autotrade/accounts', { method: 'POST', body: { label } }),
  update: (id: string, body: { label?: string; settings?: AutoSettings; enabled?: boolean; consent?: true }) =>
    call<{ account: TradingAccount }>(`/autotrade/accounts/${id}`, { method: 'PATCH', body }),
  newKey: (id: string) => call<{ key: string }>(`/autotrade/accounts/${id}/key`, { method: 'POST', body: {} }),
  disconnect: (id: string) => call<object>(`/autotrade/accounts/${id}`, { method: 'DELETE' })
};

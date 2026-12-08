/**
 * Client for the admin API (/api/v2/admin). The admin login is its own HttpOnly cookie, scoped to
 * that path; the server checks the role on every request, so hiding a button here is only
 * convenience, never the protection.
 */
import { messageFor, type Result } from './api';

export type Role = 'owner' | 'support' | 'analyst' | 'finance' | 'viewer';
export type Stage = 'in' | 'totp' | 'enroll';

export const ROLE_NAMES: Record<Role, string> = {
  owner: 'Owner',
  support: 'Support',
  analyst: 'Signals analyst',
  finance: 'Finance',
  viewer: 'Read-only viewer'
};

export const ROLE_HINTS: Record<Role, string> = {
  owner: 'Everything, including the team and roles.',
  support: 'Members: look up, edit, resend codes, short Premium extensions. No money.',
  analyst: 'Signals: run, pause, publish manually, tune the strategy. No members or money.',
  finance: 'Payments, revenue, reconciliation and refunds. Members read-only.',
  viewer: 'Sees everything allowed to others, changes nothing.'
};

export interface AdminMe {
  stage: Stage;
  admin: { id: string; email: string; name: string; role: Role };
  stepUpFresh: boolean;
}

export interface JobRun {
  at: string;
  details: Record<string, unknown> | null;
}

export interface Overview {
  members: { total: number; premium: number; free: number; new7d: number };
  /** who sends signals to members */
  generator: 'engine' | 'grok';
  signals: {
    today: number;
    open: number;
    checksWithoutSignalToday: number;
    last30d: Partial<Record<'tp_hit' | 'sl_hit' | 'expired' | 'cancelled' | 'not_filled', { count: number; pips: number }>>;
  };
  money: { monthGhs: number; monthPayments: number; last30Ghs: number; byDay: Array<{ day: string; ghs: number }> } | null;
  jobs: { signalJob: JobRun | null; outcomeTracker: JobRun | null };
  problems: { failedRenewals7d: number; webhookErrors24h: number };
  activity: Array<{ at: string; action: string; details: Record<string, unknown> | null; email: string }>;
}

export interface MemberRow {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  status: string;
  createdAt: string;
  plan: string | null;
  expiresAt: string | null;
  premium: boolean;
}

export interface AdminRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: 'invited' | 'active' | 'disabled';
  authenticator: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface MemberDetail {
  member: {
    id: string;
    email: string;
    name: string;
    phone: string | null;
    status: 'active' | 'suspended' | 'deleted';
    signalEmails: boolean;
    signalSms: boolean;
    createdAt: string;
  };
  plan: { premium: boolean; plan: string; billing: string | null; status: string | null; expiresAt: string | null; renews: boolean };
  logins: Array<{ at: string; ip: string | null; userAgent: string | null }>;
  deliveries30d: Array<{ channel: string; n: number; last: string }>;
  payments: Array<{ reference: string; amountMinor: number; currency: string; status: string; paidAt: string | null }> | null;
  history: Array<{ at: string; action: string; details: Record<string, unknown> | null; byAdmin: boolean }>;
}

export interface SignalsState {
  schedule: { paused: boolean; reason?: string; at?: string; by?: string; marketOpen: boolean; configured: boolean };
  runs: JobRun[];
  manualRuns: JobRun[];
  signals: Array<{
    id: string;
    createdAt: string;
    pair: string | null;
    direction: 'BUY' | 'SELL' | null;
    entry: number | null;
    stopLoss: number | null;
    takeProfit: number | null;
    confidence: number | null;
    generator: string;
    status: string;
    result: string | null;
    pips: number | null;
    closedAt: string | null;
  }>;
}

export const PAIRS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'GBP/JPY', 'AUD/USD', 'USD/CAD', 'EUR/JPY', 'AUD/JPY'] as const;

export type PublishInput =
  | {
      type: 'signal';
      pair: string;
      direction: 'BUY' | 'SELL';
      entry: number;
      stopLoss: number;
      takeProfit: number;
      confidence: number | null;
      insight: string;
    }
  | { type: 'tip'; title: string; intro: string; points: string[] };

export interface PublishPreview {
  check: { livePrice: number; distancePct: number; riskReward: string; stopLossPips: number; takeProfitPips: number } | null;
  email: { subject: string; html: string; text: string };
  sms: string | null;
  audience: { emailPremium: number; emailFree: number; freeSkipped: number; sms: number; smsConfigured: boolean };
  recentSignal: { at: string; pair: string | null; generator: string } | null;
}

export interface Strategy {
  version: number;
  pairs: string[];
  minSetupScore: number;
  minConfidence: number;
  minFactors: number;
  minRiskReward: number;
  maxEntryDistancePct: number;
  maxShownConfidence: number;
  signalGapHours: number;
}
export type StrategyKey = Exclude<keyof Strategy, 'version' | 'pairs'>;

export interface StrategyState {
  strategy: Strategy;
  defaults: Strategy;
  bounds: Record<StrategyKey, { min: number; max: number; step: number }>;
  history: Array<{ at: string; details: { version: number; reason: string; changed: string[]; before: Record<string, unknown>; after: Record<string, unknown> } }>;
}

export interface RecordSummary {
  signals: number;
  tp: number;
  sl: number;
  expired: number;
  notFilled: number;
  cancelled: number;
  winRate: number | null;
  pips: number;
  avgPips: number | null;
  best: number | null;
  worst: number | null;
}
export interface TrackRecord {
  months: number;
  open: number;
  total: RecordSummary;
  byMonth: Array<RecordSummary & { key: string }>;
  byPair: Array<RecordSummary & { key: string }>;
  bySource: Array<RecordSummary & { key: string }>;
  byDirection: Array<RecordSummary & { key: string }>;
}

export interface GrokAnalysis {
  pair: string;
  bias: 'up' | 'down' | 'none';
  conviction: number;
  events?: Array<{ at?: string; name: string; impact?: 'low' | 'medium' | 'high' }>;
  reasons?: string[];
  sources?: Array<{ url: string; at?: string; title?: string }>;
}
export interface ShadowTrade {
  id: string;
  reportId: string;
  pair: string;
  direction: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  takeProfit: number;
  confidence: number | null;
  reason: string;
  status: 'open' | 'rejected' | 'closed';
  rejectReason: string | null;
  result: 'tp_hit' | 'sl_hit' | 'expired' | 'not_filled' | 'cancelled' | null;
  pips: number | null;
  createdAt: string;
  closedAt: string | null;
}
export interface GeneratorState {
  generator: 'engine' | 'grok';
  changedAt: string | null;
  reason: string | null;
  grokConfigured: boolean;
  grokStats: { closedTrades: number; wins: number; avgR: number | null; weeks: number; meetsBar: boolean };
  bar: { minTrades: number; minWeeks: number; minAvgR: number };
}

export interface GrokState {
  /** Grok is the live generator */
  live: boolean;
  setup: { webhook: boolean; connector: boolean; schedule: boolean; endpoint: string };
  totals: { open: number; closed: number; rejected: number };
  triggers: Array<{ at: string; details: { outcome: 'started' | 'skipped' | 'failed'; reason?: string; stage?: string; status?: number; pairs?: number } }>;
  reports: Array<{ id: string; createdAt: string; generatedAt: string | null; analysis: GrokAnalysis[]; proposed: number; accepted: number }>;
  trades: ShadowTrade[];
}

const ADMIN_MESSAGES: Record<string, string> = {
  unchanged: 'Nothing changed.',
  duplicate: 'This was already sent.',
  no_price: "Couldn't get the live price. Try again in a minute.",
  grant_limit: 'Support can give up to 7 days. Ask the Owner for longer.',
  not_active: 'This account is suspended or deleted, so it cannot log in.',
  cooldown: 'A code was sent less than a minute ago. Wait a moment and try again.',
  already_suspended: 'This account is already suspended.',
  already_active: 'This account is already active.',
  market_closed: 'The forex market is closed (Friday 21:00 to Sunday 22:00 UTC). Runs are refused until it opens.',
  not_configured: 'The signal job is not configured on this server.',
  already_paused: 'The hourly run is already paused.',
  autotrade_already_paused: 'Auto-trading is already paused.',
  autotrade_already_running: 'Auto-trading is already running.',
  already_running: 'The hourly run is already running.',
  not_open: 'Only open signals can be cancelled.',
  grok_busy: 'The hourly jobs are using the price feed right now. Try again in a few minutes.',
  not_found: 'Not found. It may have been deleted.',
  admin_auth_required: 'Your admin session has ended. Please log in again.',
  locked: 'Too many wrong authenticator codes. The account is locked for 15 minutes.',
  invalid_code: "That code isn't right. Check the time on your phone and try the newest code.",
  enroll_first: 'Set up your authenticator app first.',
  already_enrolled: 'An authenticator is already set up for this account.',
  step_up_required: 'Confirm with a fresh authenticator code.',
  forbidden: "Your role doesn't allow this.",
  bad_origin: 'This request came from another site and was refused.',
  no_account: 'Ask them to create a free Auralis account with this email first, then invite them.',
  already_admin: 'That account is already on the team.',
  last_owner: 'There must always be at least one active Owner.',
  not_yourself: "You can't change your own role or status. Ask another Owner."
};

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<Result<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/v2${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: init.body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body)
    });
  } catch {
    return { ok: false, error: 'network', message: messageFor('network'), status: 0 };
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok && data.ok !== false) return { ...(data as T), ok: true };
  const error = typeof data.error === 'string' ? data.error : 'internal_error';
  const generic = messageFor(error, data);
  // the member wording for invalid_code talks about emails; keep it for the email step
  const message =
    typeof data.message === 'string' && ['invalid_input', 'rejected', 'market_closed', 'no_price', 'not_configured'].includes(error)
      ? data.message
      : (error === 'invalid_code' && 'attemptsLeft' in data) || !(error in ADMIN_MESSAGES)
        ? generic
        : ADMIN_MESSAGES[error]!;
  return { ok: false, error, message, status: res.status, retryAfter: data.retryAfter as number | undefined };
}

export const adminApi = {
  me: () => call<AdminMe>('/admin/me'),
  requestCode: (email: string) => call<object>('/admin/auth/request-code', { body: { email } }),
  verifyCode: (email: string, code: string) => call<{ next: Stage }>('/admin/auth/verify-code', { body: { email, code } }),
  enrollStart: () => call<{ secret: string; otpauth: string; account: string }>('/admin/auth/enroll'),
  enrollFinish: (code: string) => call<{ recoveryCodes: string[] }>('/admin/auth/enroll', { body: { code } }),
  totp: (body: { code: string } | { recoveryCode: string }) => call<object>('/admin/auth/totp', { body }),
  stepUp: (code: string) => call<{ until: string }>('/admin/auth/step-up', { body: { code } }),
  logout: () => call<object>('/admin/auth/logout', { method: 'POST' }),
  overview: () => call<Overview>('/admin/overview'),
  members: (q: string, plan: 'all' | 'premium' | 'free' | 'suspended' = 'all', offset = 0) =>
    call<{ members: MemberRow[]; total: number }>(`/admin/members?q=${encodeURIComponent(q)}&plan=${plan}&offset=${offset}`),
  admins: () => call<{ admins: AdminRow[] }>('/admin/admins'),
  invite: (email: string, role: Role) => call<{ id: string }>('/admin/admins', { body: { email, role } }),
  changeAdmin: (id: string, change: { role?: Role; status?: 'active' | 'disabled' }) =>
    call<object>(`/admin/admins/${id}`, { method: 'PATCH', body: change }),
  member: (id: string) => call<MemberDetail>(`/admin/members/${id}`),
  editMember: (id: string, body: { name?: string; phone?: string | null; signalEmails?: boolean; signalSms?: boolean }) =>
    call<object>(`/admin/members/${id}`, { method: 'PATCH', body }),
  resendCode: (id: string) => call<object>(`/admin/members/${id}/resend-code`, { method: 'POST' }),
  grantPremium: (id: string, days: number, reason: string) =>
    call<{ expiresAt: string }>(`/admin/members/${id}/premium`, { body: { days, reason } }),
  setSuspended: (id: string, suspend: boolean, reason: string) =>
    call<object>(`/admin/members/${id}/${suspend ? 'suspend' : 'restore'}`, { body: { reason } }),
  deleteMember: (id: string, reason: string) => call<object>(`/admin/members/${id}/delete`, { body: { reason } }),
  signals: () => call<SignalsState>('/admin/signals'),
  runSignals: () => call<{ result: { outcome: string; pair?: string; reason?: string } }>('/admin/signals/run', { method: 'POST' }),
  setPaused: (pause: boolean, reason: string) => call<object>(`/admin/signals/${pause ? 'pause' : 'resume'}`, { body: { reason } }),
  cancelSignal: (id: string, reason: string) => call<object>(`/admin/signals/${id}/cancel`, { body: { reason } }),
  previewPublish: (body: PublishInput) => call<PublishPreview>('/admin/publish/preview', { body }),
  publish: (body: PublishInput, key: string) =>
    call<{ signalId: string; delivery: { sent: number; failed: number; skippedFreeLimit: number }; sms: { sent: number; failed: number } | null }>(
      '/admin/publish',
      { body: { ...body, key } }
    ),
  strategy: () => call<StrategyState>('/admin/strategy'),
  saveStrategy: (values: Omit<Strategy, 'version'>, reason: string) =>
    call<{ strategy: Strategy }>('/admin/strategy', { method: 'PUT', body: { ...values, reason } }),
  grok: () => call<GrokState>('/admin/grok'),
  generator: () => call<GeneratorState>('/admin/strategy/generator'),
  setGenerator: (generator: 'engine' | 'grok', reason: string) =>
    call<{ generator: 'engine' | 'grok' }>('/admin/strategy/generator', { method: 'PUT', body: { generator, reason } }),
  runGrok: (goldDone: boolean) =>
    call<{ step: 'gold'; gold: string; waitSeconds: number } | { step: 'start'; result: GrokState['triggers'][number]['details'] }>('/admin/grok/run', {
      method: 'POST',
      body: { goldDone }
    }),
  trackRecord: (months: number, source: 'all' | 'pipeline' | 'manual' | 'grok') =>
    call<TrackRecord>(`/admin/track-record?months=${months}${source === 'all' ? '' : `&source=${source}`}`),
  resetAuthenticator: (id: string) => call<object>(`/admin/admins/${id}/reset-authenticator`, { method: 'POST' }),
  autotrade: () => call<AutotradeAdmin>('/admin/autotrade'),
  setAutotradePaused: (pause: boolean, reason: string) => call<object>(`/admin/autotrade/${pause ? 'pause' : 'resume'}`, { body: { reason } }),
  autotradeAccountOff: (id: string, reason: string) => call<object>(`/admin/autotrade/accounts/${id}/off`, { body: { reason } })
};

/** "admin.admin_invited" -> "Admin invited" for the activity list. */
export const actionLabel = (action: string) => {
  const a = action.replace(/^admin\./, '').replace(/_/g, ' ');
  return a.charAt(0).toUpperCase() + a.slice(1);
};

export interface AutotradeAdmin {
  pause: { paused: boolean; reason?: string; at?: string; by?: string };
  totals: { connected: number; on: number; online: number; real: number };
  week: Partial<Record<'sent' | 'placed' | 'filled' | 'skipped' | 'failed' | 'closed' | 'cancelled', number>>;
  accounts: Array<{
    id: string;
    label: string;
    email: string;
    name: string;
    enabled: boolean;
    online: boolean;
    lastSeenAt: string | null;
    broker: string | null;
    server: string | null;
    accountType: string | null;
    currency: string | null;
    balance: number | null;
    eaVersion: string | null;
    consentAt: string | null;
    settings: { sizing: 'risk' | 'fixed'; riskPct: number; lots: number; maxOpenTrades: number; maxDailyLossPct: number };
  }>;
  executions: Array<{
    id: string;
    at: string;
    account: string;
    email: string;
    pair: string | null;
    direction: 'BUY' | 'SELL' | null;
    status: string;
    reason: string | null;
    lots: number | null;
    profit: number | null;
  }>;
}

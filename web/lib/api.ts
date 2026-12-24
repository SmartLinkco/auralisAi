/**
 * Client for the Auralis API (/api/v2). The login is an HttpOnly cookie the browser sends
 * itself; page code never sees it. The server decides plan, payment and access; pages only
 * show what it says.
 */

export type Billing = 'monthly' | 'annual';
export type PayMethod = 'mobile_money' | 'card';

export interface Me {
  user: {
    id: string;
    email: string;
    name: string;
    phone: string | null;
    signalEmails: boolean;
    signalSms: boolean;
    createdAt: string | null;
  };
  plan: 'free' | 'premium';
  subscription: {
    plan: string;
    billing: Billing | null;
    status: 'active' | 'cancelled' | string;
    expiresAt: string | null;
    renews: boolean;
  } | null;
}

export interface Signal {
  id: string;
  type: 'signal' | 'tip';
  timestamp: string;
  pair: string | null;
  direction: 'BUY' | 'SELL' | null;
  entry: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  riskReward: number | null;
  confidence: number | null;
  title: string | null;
  insight: string | null;
  status: string;
  result: 'tp_hit' | 'sl_hit' | 'expired' | 'cancelled' | 'not_filled' | null;
  pips: number | null;
  /** how to place it (null on signals sent before order types) */
  orderType: OrderType | null;
  validUntil: string | null;
  /** when the hourly price check last looked */
  checkedAt: string | null;
  /** still valid to place? null once closed */
  order: OrderStatus | null;
}

export type OrderType = 'market' | 'buy_limit' | 'sell_limit' | 'buy_stop' | 'sell_stop';
export interface OrderStatus {
  state: 'valid' | 'waiting' | 'filled' | 'invalid';
  text: string;
}

export type Ok<T> = { ok: true } & T;
export type Fail = { ok: false; error: string; message: string; status: number; retryAfter?: number };
export type Result<T> = Ok<T> | Fail;

const BASE = '/api/v2';

export function messageFor(error: string, data: Record<string, unknown> = {}): string {
  const retry = typeof data.retryAfter === 'number' ? Math.ceil(data.retryAfter / 60) : null;
  const messages: Record<string, string> = {
    rate_limited: `Too many attempts. Please wait ${retry ? `${retry} minute${retry === 1 ? '' : 's'}` : 'a little'} and try again.`,
    invalid_email: 'Please enter a valid email address.',
    invalid_input: 'Please check the details you entered.',
    invalid_code:
      typeof data.attemptsLeft === 'number'
        ? `That code isn't right. ${data.attemptsLeft} attempt${data.attemptsLeft === 1 ? '' : 's'} left.`
        : "That code isn't right, or it has expired. Request a new one.",
    code_expired: 'That code has expired. Request a new one.',
    code_locked: 'Too many wrong attempts. Request a new code.',
    email_failed: "We couldn't send the email. Please try again in a minute.",
    invalid_phone: 'Please enter a valid mobile number, e.g. 024 123 4567.',
    already_subscribed: 'You already have an active Premium subscription.',
    billing_unavailable: 'Payments are temporarily unavailable. Please try again later.',
    payment_provider_error: "The payment provider isn't responding. Please try again shortly.",
    no_active_subscription: 'You have no active subscription to cancel.',
    cancel_unavailable: 'Please contact support to cancel your subscription.',
    auth_required: 'Please log in to continue.',
    premium_required: 'Auto-trading is part of Premium.',
    too_many_accounts: 'You can connect up to 3 accounts. Disconnect one first.',
    consent_required: 'Please accept the risk notice to switch auto-trading on.',
    not_found: 'That account was not found. Refresh the page.',
    network: "Can't reach Auralis AI. Check your connection and try again.",
    internal_error: `Something went wrong on our side. Please try again.${data.requestId ? ` (ref ${String(data.requestId)})` : ''}`
  };
  return messages[error] ?? 'Something went wrong. Please try again.';
}

export async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<Result<T>> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method: init.method ?? 'GET',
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
  return { ok: false, error, message: messageFor(error, data), status: res.status, retryAfter: data.retryAfter as number | undefined };
}

export const api = {
  me: () => call<Me>('/me'),
  requestCode: (email: string) => call<object>('/auth/request-code', { method: 'POST', body: { email } }),
  verifyCode: (email: string, code: string) => call<object>('/auth/verify-code', { method: 'POST', body: { email, code } }),
  signup: (email: string, name: string, phone?: string) =>
    call<object>('/auth/signup', { method: 'POST', body: { email, name, ...(phone ? { phone } : {}) } }),
  logout: () => call<object>('/auth/logout', { method: 'POST' }),
  signals: (limit = 20) => call<{ plan: 'free' | 'premium'; signals: Signal[] }>(`/signals?limit=${limit}`),
  preferences: (prefs: { signalEmails?: boolean; signalSms?: boolean; phone?: string | null }) =>
    call<{ user?: Me['user'] }>('/me/preferences', { method: 'PATCH', body: prefs }),
  checkout: (billing: Billing, method: PayMethod) =>
    call<{ authorizationUrl: string; recurring: boolean }>('/billing/checkout', { method: 'POST', body: { billing, method } }),
  cancel: () => call<{ status: string; accessUntil: string }>('/billing/cancel', { method: 'POST' }),
  deleteAccount: () => call<object>('/me/delete', { method: 'POST' }),
  enterprise: (form: Record<string, string>) => call<{ duplicate?: boolean }>('/enterprise/inquiry', { method: 'POST', body: form })
};

/** Sends a logged-in user to Paystack. Returns an error message when it can't. */
export async function startCheckout(billing: Billing, method: PayMethod): Promise<string | null> {
  const r = await api.checkout(billing, method);
  if (r.ok && r.authorizationUrl) {
    window.location.href = r.authorizationUrl;
    return null;
  }
  if (!r.ok && r.error === 'auth_required') {
    window.location.href = `/login?next=${encodeURIComponent(`premium-${billing}-${method}`)}`;
    return null;
  }
  return r.ok ? messageFor('internal_error') : r.message;
}

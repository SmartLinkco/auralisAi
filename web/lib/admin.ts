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
  signals: {
    today: number;
    open: number;
    checksWithoutSignalToday: number;
    last30d: Partial<Record<'tp_hit' | 'sl_hit' | 'expired' | 'cancelled', { count: number; pips: number }>>;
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

const ADMIN_MESSAGES: Record<string, string> = {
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
  const message = (error === 'invalid_code' && 'attemptsLeft' in data) || !(error in ADMIN_MESSAGES) ? generic : ADMIN_MESSAGES[error]!;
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
  members: (q: string) => call<{ members: MemberRow[] }>(`/admin/members?q=${encodeURIComponent(q)}`),
  admins: () => call<{ admins: AdminRow[] }>('/admin/admins'),
  invite: (email: string, role: Role) => call<{ id: string }>('/admin/admins', { body: { email, role } }),
  changeAdmin: (id: string, change: { role?: Role; status?: 'active' | 'disabled' }) =>
    call<object>(`/admin/admins/${id}`, { method: 'PATCH', body: change }),
  resetAuthenticator: (id: string) => call<object>(`/admin/admins/${id}/reset-authenticator`, { method: 'POST' })
};

/** "admin.admin_invited" -> "Admin invited" for the activity list. */
export const actionLabel = (action: string) => {
  const a = action.replace(/^admin\./, '').replace(/_/g, ' ');
  return a.charAt(0).toUpperCase() + a.slice(1);
};

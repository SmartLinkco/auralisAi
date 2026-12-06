import { createHmac, timingSafeEqual } from 'node:crypto';

/** Paystack signs webhook bodies with HMAC-SHA512 of the raw body, keyed by the secret key. */
export function validPaystackSignature(secretKey: string, rawBody: string, signature: string | undefined) {
  if (!signature) return false;
  const expected = Buffer.from(createHmac('sha512', secretKey).update(rawBody).digest('hex'), 'hex');
  const given = Buffer.from(signature, 'hex');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export interface CheckoutRequest {
  email: string;
  amountMinor: number;
  currency: string;
  reference: string;
  metadata: Record<string, string>;
  /** Paystack plan code: makes the payment a recurring subscription */
  planCode?: string;
  /** Payment methods offered on Paystack's page, e.g. ['card'] or ['mobile_money'] */
  channels?: string[];
  callbackUrl?: string;
}

export interface Paystack {
  /** Secret key; empty when billing isn't configured. */
  secretKey: string;
  /** Paystack plan codes per billing period; without them checkout is a one-off payment */
  planCodes: Partial<Record<'monthly' | 'annual', string>>;
  initialize(req: CheckoutRequest): Promise<{ authorizationUrl: string; reference: string }>;
  /** Stop a subscription renewing (the paid period still runs to its end). */
  disableSubscription(code: string, emailToken: string): Promise<void>;
  /** What a plan charges, to catch plan codes left over from an old price */
  planAmount?(code: string): Promise<{ amountMinor: number; currency: string }>;
}

async function paystackApi<T>(secretKey: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://api.paystack.co${path}`, {
    method,
    headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const json = (await res.json().catch(() => ({}))) as { status?: boolean; message?: string; data?: T };
  if (!res.ok || !json.status) throw new Error(`Paystack ${method} ${path} failed: ${res.status} ${json.message ?? ''}`);
  return json.data as T;
}

export function paystackClient(secretKey: string, planCodes: Paystack['planCodes'] = {}): Paystack {
  return {
    secretKey,
    planCodes,
    async initialize(req) {
      const data = await paystackApi<{ authorization_url?: string; reference?: string }>(
        secretKey,
        'POST',
        '/transaction/initialize',
        {
          email: req.email,
          amount: req.amountMinor,
          currency: req.currency,
          reference: req.reference,
          metadata: req.metadata,
          ...(req.planCode ? { plan: req.planCode } : {}),
          ...(req.channels?.length ? { channels: req.channels } : {}),
          ...(req.callbackUrl ? { callback_url: req.callbackUrl } : {})
        }
      );
      if (!data?.authorization_url) throw new Error('Paystack initialize returned no authorization_url');
      return { authorizationUrl: data.authorization_url, reference: data.reference ?? req.reference };
    },
    async disableSubscription(code, emailToken) {
      await paystackApi(secretKey, 'POST', '/subscription/disable', { code, token: emailToken });
    },
    async planAmount(code) {
      const p = await paystackApi<{ amount: number; currency: string }>(secretKey, 'GET', `/plan/${encodeURIComponent(code)}`);
      return { amountMinor: Number(p.amount), currency: p.currency };
    }
  };
}

export interface PaystackPlan {
  name: string;
  plan_code: string;
  interval: string;
  amount: number;
  currency: string;
}

/** Plans on the account (first 100). Used by scripts/paystack-plans.ts. */
export const listPlans = (secretKey: string) => paystackApi<PaystackPlan[]>(secretKey, 'GET', '/plan?perPage=100');

export const createPlan = (secretKey: string, plan: Omit<PaystackPlan, 'plan_code'>) =>
  paystackApi<PaystackPlan>(secretKey, 'POST', '/plan', plan);

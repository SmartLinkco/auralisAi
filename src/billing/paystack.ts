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
  callbackUrl?: string;
}

export interface Paystack {
  /** Secret key; empty when billing isn't configured. */
  secretKey: string;
  initialize(req: CheckoutRequest): Promise<{ authorizationUrl: string; reference: string }>;
}

export function paystackClient(secretKey: string): Paystack {
  return {
    secretKey,
    async initialize(req) {
      const res = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: req.email,
          amount: req.amountMinor,
          currency: req.currency,
          reference: req.reference,
          metadata: req.metadata,
          ...(req.callbackUrl ? { callback_url: req.callbackUrl } : {})
        })
      });
      const body = (await res.json().catch(() => ({}))) as {
        status?: boolean;
        message?: string;
        data?: { authorization_url?: string; reference?: string };
      };
      if (!res.ok || !body.status || !body.data?.authorization_url) {
        throw new Error(`Paystack initialize failed: ${res.status} ${body.message ?? ''}`);
      }
      return { authorizationUrl: body.data.authorization_url, reference: body.data.reference ?? req.reference };
    }
  };
}

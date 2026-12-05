import { paystackClient } from './billing/paystack';
import { createDb } from './db/client';
import type { Db, Deps } from './deps';
import { resendMailer } from './services/mailer';
import { upstashLimiter } from './services/rateLimit';

function required(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

/** Production dependencies from environment variables (see .env.example). */
export function depsFromEnv(): Deps {
  return {
    db: createDb(required('DATABASE_URL')) as unknown as Db,
    mailer: resendMailer(required('RESEND_API_KEY'), required('RESEND_FROM')),
    limiter: upstashLimiter(required('UPSTASH_REDIS_REST_URL'), required('UPSTASH_REDIS_REST_TOKEN')),
    // Optional until billing goes live: billing routes answer 503 without it.
    paystack: paystackClient(process.env.PAYSTACK_SECRET_KEY ?? '', {
      monthly: process.env.PAYSTACK_PLAN_MONTHLY || undefined,
      annual: process.env.PAYSTACK_PLAN_ANNUAL || undefined
    }),
    appUrl: process.env.APP_URL?.replace(/\/$/, ''),
    secret: required('SESSION_COOKIE_SECRET'),
    secureCookies: process.env.INSECURE_COOKIES !== '1',
    now: () => new Date()
  };
}

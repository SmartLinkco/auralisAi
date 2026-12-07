import { paystackClient } from './billing/paystack.js';
import { createDb } from './db/client.js';
import { emailAlerts } from './lib/observe.js';
import { kalertSms } from './services/sms.js';
import { gemini } from './signals/gemini.js';
import { twelveData } from './signals/marketData.js';
import type { Db, Deps } from './deps.js';
import { resendMailer } from './services/mailer.js';
import { upstashLimiter } from './services/rateLimit.js';

function required(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

/** Production dependencies from environment variables (see .env.example). */
export function depsFromEnv(): Deps {
  const mailer = resendMailer(required('RESEND_API_KEY'), required('RESEND_FROM'));
  const limiter = upstashLimiter(required('UPSTASH_REDIS_REST_URL'), required('UPSTASH_REDIS_REST_TOKEN'));
  return {
    db: createDb(required('DATABASE_URL')) as unknown as Db,
    mailer,
    limiter,
    sms:
      process.env.KALERT_API_KEY && process.env.KALERT_SENDER_ID
        ? kalertSms(process.env.KALERT_API_KEY, process.env.KALERT_SENDER_ID)
        : undefined,
    enquiryTo: process.env.ENQUIRY_EMAIL || process.env.ALERT_EMAIL || undefined,
    alert: emailAlerts({ to: process.env.ALERT_EMAIL || undefined, mailer, limiter }),
    // Optional until billing goes live: billing routes answer 503 without it.
    paystack: paystackClient(process.env.PAYSTACK_SECRET_KEY ?? '', {
      monthly: process.env.PAYSTACK_PLAN_MONTHLY || undefined,
      annual: process.env.PAYSTACK_PLAN_ANNUAL || undefined
    }),
    appUrl: process.env.APP_URL?.replace(/\/$/, ''),
    marketData: process.env.TWELVE_DATA_API_KEY ? twelveData(process.env.TWELVE_DATA_API_KEY) : undefined,
    ai: process.env.GEMINI_API_KEY ? gemini(process.env.GEMINI_API_KEY, process.env.GEMINI_MODEL || 'gemini-2.5-flash') : undefined,
    cronSecret: process.env.CRON_SECRET || undefined,
    grok: {
      webhookUrl: process.env.GROK_BOT_WEBHOOK_URL || undefined,
      webhookKey: process.env.GROK_BOT_WEBHOOK_KEY || undefined,
      connectorToken: process.env.GROK_CONNECTOR_TOKEN || undefined
    },
    secret: required('SESSION_COOKIE_SECRET'),
    secureCookies: process.env.INSECURE_COOKIES !== '1',
    now: () => new Date()
  };
}

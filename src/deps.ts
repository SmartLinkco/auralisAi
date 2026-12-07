import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { Paystack } from './billing/paystack.js';
import type { Alert } from './lib/observe.js';
import type { SmsSender } from './services/sms.js';
import type * as schema from './db/schema.js';
import type { SignalAI } from './signals/gemini.js';
import type { MarketData } from './signals/marketData.js';
import type { Mailer } from './services/mailer.js';
import type { RateLimiter } from './services/rateLimit.js';

/** Any Drizzle Postgres database (Neon HTTP in production, PGlite in tests). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface Deps {
  db: Db;
  mailer: Mailer;
  limiter: RateLimiter;
  /** emails ALERT_EMAIL about failures that need a human (rate-limited per kind) */
  alert: Alert;
  paystack: Paystack;
  /** Public site origin, e.g. https://auralis.example; Paystack returns users here after paying */
  appUrl?: string;
  /** Signal job (P1-08); the job reports not_configured without them */
  marketData?: MarketData;
  ai?: SignalAI;
  /** Bearer token the scheduler must send to /cron/* */
  cronSecret?: string;
  /** Premium signal SMS (Kalert); skipped when not configured */
  sms?: SmsSender;
  /**
   * Grok Bot research routine (shadow). webhookUrl/webhookKey: the routine's webhook trigger, which
   * /cron/grok calls. connectorToken: what the Bot's custom connector sends as a Bearer token to
   * /integrations/grok/mcp. Each part is off while its value is missing.
   */
  grok?: { webhookUrl?: string; webhookKey?: string; connectorToken?: string };
  /** where enterprise enquiries go; falls back to the alert address */
  enquiryTo?: string;
  /** keys the OTP code hashes */
  secret: string;
  /** Secure cookies; false only for local http testing */
  secureCookies: boolean;
  now: () => Date;
}

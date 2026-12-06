import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { Paystack } from './billing/paystack';
import type { Alert } from './lib/observe';
import type { SmsSender } from './services/sms';
import type * as schema from './db/schema';
import type { SignalAI } from './signals/gemini';
import type { MarketData } from './signals/marketData';
import type { Mailer } from './services/mailer';
import type { RateLimiter } from './services/rateLimit';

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
  /** where enterprise enquiries go; falls back to the alert address */
  enquiryTo?: string;
  /** keys the OTP code hashes */
  secret: string;
  /** Secure cookies; false only for local http testing */
  secureCookies: boolean;
  now: () => Date;
}

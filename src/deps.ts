import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from './db/schema';
import type { Mailer } from './services/mailer';
import type { RateLimiter } from './services/rateLimit';

/** Any Drizzle Postgres database (Neon HTTP in production, PGlite in tests). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface Deps {
  db: Db;
  mailer: Mailer;
  limiter: RateLimiter;
  /** keys the OTP code hashes */
  secret: string;
  /** Secure cookies; false only for local http testing */
  secureCookies: boolean;
  now: () => Date;
}

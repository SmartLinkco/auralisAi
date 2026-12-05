import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { createApp } from '../../src/app';
import * as schema from '../../src/db/schema';
import type { Db, Deps } from '../../src/deps';
import type { Mail, Mailer } from '../../src/services/mailer';
import { memoryLimiter } from '../../src/services/rateLimit';

export const TABLES =
  'users, sessions, otp_codes, subscriptions, payments, webhook_events, signals, signal_outcomes, signal_deliveries, audit_log, api_keys';

/** One migrated in-process Postgres per test file. */
export async function createTestDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: './drizzle' });
  return { client, db };
}

export function createTestApp(db: Db) {
  let time = new Date('2026-12-05T12:00:00Z').getTime();
  const outbox: Mail[] = [];
  const mailer: Mailer & { fail: boolean } = {
    fail: false,
    async send(mail) {
      if (this.fail) throw new Error('mail down');
      outbox.push(mail);
    }
  };
  const deps: Deps = {
    db,
    mailer,
    limiter: memoryLimiter(() => time),
    secret: 'test-secret',
    secureCookies: true,
    now: () => new Date(time)
  };
  const app = createApp(deps);

  const call = (path: string, init: { method?: string; body?: unknown; cookie?: string; ip?: string } = {}) =>
    app.request(`/api/v2${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: {
        'Content-Type': 'application/json',
        'x-real-ip': init.ip ?? '203.0.113.7',
        ...(init.cookie ? { Cookie: init.cookie } : {})
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body)
    });

  return {
    app,
    deps,
    mailer,
    outbox,
    call,
    advance: (ms: number) => {
      time += ms;
    },
    lastCode: () => outbox.at(-1)?.text.match(/\b(\d{6})\b/)?.[1]
  };
}

/** "auralis_session=…" from a response, for sending back as a Cookie header. */
export const sessionCookie = (res: Response) => res.headers.get('set-cookie')?.match(/auralis_session=[^;]+/)?.[0];

import { createHmac } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { createApp } from '../../src/app.js';
import type { CheckoutRequest, Paystack } from '../../src/billing/paystack.js';
import { PLANS } from '../../src/billing/plans.js';
import * as schema from '../../src/db/schema.js';
import type { Db, Deps } from '../../src/deps.js';
import type { Mail, Mailer } from '../../src/services/mailer.js';
import { memoryLimiter } from '../../src/services/rateLimit.js';

export const PAYSTACK_TEST_SECRET = 'sk_test_fake_for_tests';

export const TABLES =
  'users, sessions, otp_codes, subscriptions, payments, webhook_events, signals, signal_outcomes, signal_deliveries, audit_log, api_keys, admins, admin_sessions, app_settings, grok_reports, shadow_signals, trading_accounts, trade_executions, billing_reminders';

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
  const mailer: Mailer & { fail: boolean; batches: number } = {
    fail: false,
    async send(mail) {
      if (this.fail) throw new Error('mail down');
      outbox.push(mail);
    },
    batches: 0,
    async sendBatch(mails) {
      if (this.fail) throw new Error('mail down');
      if (mails.length > 100) throw new Error('batch too big');
      this.batches++;
      outbox.push(...mails);
    }
  };
  const checkouts: CheckoutRequest[] = [];
  const disabled: Array<{ code: string; token: string }> = [];
  const planAmounts: Record<string, { amountMinor: number; currency: string }> = {
    PLN_monthly_test: { amountMinor: PLANS.monthly.amountMinor, currency: 'GHS' },
    PLN_annual_test: { amountMinor: PLANS.annual.amountMinor, currency: 'GHS' }
  };
  const paystack: Paystack & { failDisable: boolean } = {
    secretKey: PAYSTACK_TEST_SECRET,
    planCodes: { monthly: 'PLN_monthly_test', annual: 'PLN_annual_test' },
    planAmount: async code => planAmounts[code]!,
    failDisable: false,
    async initialize(req) {
      checkouts.push(req);
      return { authorizationUrl: `https://checkout.paystack.test/${req.reference}`, reference: req.reference };
    },
    async disableSubscription(code, token) {
      if (this.failDisable) throw new Error('paystack down');
      disabled.push({ code, token });
    }
  };
  const alerts: Array<{ kind: string; summary: string; details?: Record<string, unknown> }> = [];
  const deps: Deps = {
    db,
    mailer,
    alert: async (kind, summary, details) => {
      alerts.push({ kind, summary, details });
    },
    limiter: memoryLimiter(() => time),
    paystack,
    appUrl: 'https://auralis.test',
    secret: 'test-secret',
    secureCookies: true,
    now: () => new Date(time)
  };
  const app = createApp(deps);

  const call = (path: string, init: { method?: string; body?: unknown; cookie?: string; ip?: string; origin?: string } = {}) =>
    app.request(`/api/v2${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: {
        'Content-Type': 'application/json',
        'x-real-ip': init.ip ?? '203.0.113.7',
        ...(init.cookie ? { Cookie: init.cookie } : {}),
        ...(init.origin ? { Origin: init.origin } : {})
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body)
    });

  return {
    app,
    deps,
    mailer,
    outbox,
    checkouts,
    disabled,
    alerts,
    planAmounts,
    paystack,
    call,
    /** POST a Paystack webhook signed like Paystack does (or with a given signature). */
    webhook: (event: unknown, signature?: string) => {
      const raw = JSON.stringify(event);
      return app.request('/api/v2/webhooks/paystack', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paystack-signature': signature ?? createHmac('sha512', PAYSTACK_TEST_SECRET).update(raw).digest('hex')
        },
        body: raw
      });
    },
    advance: (ms: number) => {
      time += ms;
    },
    lastCode: () => outbox.at(-1)?.text.match(/\b(\d{6})\b/)?.[1]
  };
}

/** "auralis_session=…" from a response, for sending back as a Cookie header. */
export const sessionCookie = (res: Response) => res.headers.get('set-cookie')?.match(/auralis_session=[^;]+/)?.[0];

/** "auralis_admin=…" from a response. */
export const adminCookie = (res: Response) => res.headers.get('set-cookie')?.match(/auralis_admin=[^;]+/)?.[0];

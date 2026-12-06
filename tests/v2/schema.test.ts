/**
 * Applies drizzle/ migrations to an in-process Postgres (PGlite) and checks that
 * the database itself rejects the bad states Phase 0 guarded against in code.
 */
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let client: PGlite;
let db: TestDb;

// One migrated database per file; every test starts from empty tables.
beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: './drizzle' });
});

beforeEach(async () => {
  await client.exec(`
    truncate users, sessions, otp_codes, subscriptions, payments, webhook_events,
             signals, signal_outcomes, signal_deliveries, audit_log, api_keys
    restart identity cascade;
  `);
});

/** drizzle wraps driver errors; the Postgres constraint name is on the cause. */
async function rejectsWith(promise: Promise<unknown>, constraint: string) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e as { message?: string; cause?: { message?: string; constraint?: string } }
  );
  expect(err, `expected violation of ${constraint}`).not.toBeNull();
  const text = [err?.message, err?.cause?.message, err?.cause?.constraint].join(' ');
  expect(text).toContain(constraint);
}

async function makeUser(email = 'trader@example.com') {
  const [user] = await db.insert(schema.users).values({ email, name: 'Trader' }).returning();
  return user!;
}

const future = () => new Date(Date.now() + 30 * 864e5);

describe('users', () => {
  it('rejects a second account with the same email in different case', async () => {
    await makeUser('Kofi@Example.com');
    await rejectsWith(makeUser('kofi@example.com'), 'users_email_lower_uq');
  });
});

describe('payments', () => {
  it('rejects a replayed payment reference', async () => {
    const user = await makeUser();
    const row = { userId: user.id, reference: 'REF_1', amountMinor: 29900, currency: 'GHS', status: 'success' as const };
    await db.insert(schema.payments).values(row);
    await rejectsWith(db.insert(schema.payments).values(row), 'payments_provider_reference_uq');
  });

  it('rejects zero amounts and malformed currencies', async () => {
    await rejectsWith(
      db.insert(schema.payments).values({ reference: 'R0', amountMinor: 0, currency: 'GHS', status: 'success' }),
      'payments_amount_positive'
    );
    await rejectsWith(
      db.insert(schema.payments).values({ reference: 'R1', amountMinor: 100, currency: 'ghs', status: 'success' }),
      'payments_currency_iso'
    );
  });
});

describe('webhook events', () => {
  it('records each provider event only once', async () => {
    const ev = { provider: 'paystack', eventKey: 'charge.success:REF_1', eventType: 'charge.success', payload: {} };
    await db.insert(schema.webhookEvents).values(ev);
    await rejectsWith(db.insert(schema.webhookEvents).values(ev), 'webhook_events_provider_key_uq');
  });
});

describe('subscriptions', () => {
  it('allows only one current subscription per user, but keeps expired history', async () => {
    const user = await makeUser();
    await db.insert(schema.subscriptions).values({ userId: user.id, plan: 'free', status: 'expired' });
    await db.insert(schema.subscriptions).values({ userId: user.id, plan: 'free' });
    await rejectsWith(
      db.insert(schema.subscriptions).values({
        userId: user.id, plan: 'premium', billing: 'monthly', expiresAt: future()
      }),
      'subscriptions_one_current_uq'
    );
  });

  it('requires premium to have a billing period and an end date', async () => {
    const user = await makeUser();
    await rejectsWith(
      db.insert(schema.subscriptions).values({ userId: user.id, plan: 'premium' }),
      'subscriptions_premium_shape'
    );
  });
});

describe('otp codes', () => {
  it('allows only one pending code per user', async () => {
    const user = await makeUser();
    const code = { userId: user.id, codeHash: 'h', expiresAt: future() };
    await db.insert(schema.otpCodes).values(code);
    await rejectsWith(db.insert(schema.otpCodes).values(code), 'otp_one_pending_per_user_uq');
  });

  it('caps attempts at 5', async () => {
    const user = await makeUser();
    await rejectsWith(
      db.insert(schema.otpCodes).values({ userId: user.id, codeHash: 'h', expiresAt: future(), attempts: 6 }),
      'otp_attempts_range'
    );
  });
});

describe('signals', () => {
  const base = { type: 'signal' as const, pair: 'EUR/USD', generator: 'test', status: 'live' as const, confidence: 80 };

  it('accepts a valid BUY and a valid SELL', async () => {
    await db.insert(schema.signals).values({ ...base, direction: 'BUY', entry: '1.08', stopLoss: '1.07', takeProfit: '1.10' });
    await db.insert(schema.signals).values({ ...base, direction: 'SELL', entry: '1.08', stopLoss: '1.09', takeProfit: '1.06' });
  });

  it('rejects a trade signal without a stop loss', async () => {
    await rejectsWith(
      db.insert(schema.signals).values({ ...base, direction: 'BUY', entry: '1.08', takeProfit: '1.10' }),
      'signals_trade_levels'
    );
  });

  it('rejects a BUY with its stop loss above entry', async () => {
    await rejectsWith(
      db.insert(schema.signals).values({ ...base, direction: 'BUY', entry: '1.08', stopLoss: '1.09', takeProfit: '1.10' }),
      'signals_trade_levels'
    );
  });

  it('rejects reward smaller than risk', async () => {
    await rejectsWith(
      db.insert(schema.signals).values({ ...base, direction: 'BUY', entry: '1.08', stopLoss: '1.07', takeProfit: '1.085' }),
      'signals_trade_levels'
    );
  });

  it('accepts an educational tip without levels', async () => {
    await db.insert(schema.signals).values({
      type: 'tip', title: 'Risk', insight: 'Never risk more than 1%', generator: 'test', status: 'educational'
    });
  });

  it('rejects confidence outside 0-100', async () => {
    await rejectsWith(
      db.insert(schema.signals).values({
        ...base, confidence: 150, direction: 'BUY', entry: '1.08', stopLoss: '1.07', takeProfit: '1.10'
      }),
      'signals_confidence_range'
    );
  });
});

describe('deleting a user', () => {
  it('removes their sessions and keeps their payments for accounting', async () => {
    const user = await makeUser();
    await db.insert(schema.sessions).values({ userId: user.id, tokenHash: 't', expiresAt: future() });
    await db.insert(schema.payments).values({
      userId: user.id, reference: 'REF_9', amountMinor: 29900, currency: 'GHS', status: 'success'
    });
    await db.delete(schema.users);
    expect(await db.select().from(schema.sessions)).toHaveLength(0);
    const [payment] = await db.select().from(schema.payments);
    expect(payment?.userId).toBeNull();
  });
});

/**
 * Auralis AI database schema (Phase 1, P1-02).
 *
 * Invariants enforced by Postgres itself, not just application code:
 *  - one account per email, case-insensitive
 *  - a payment reference can only be recorded once (no replayed payments)
 *  - a webhook event is processed once (idempotent Paystack webhooks)
 *  - at most one current (active or cancelled) subscription per user
 *  - every trade signal has SL/TP on the correct side of entry and R:R >= 1
 *  - secrets (session tokens, OTP codes, API keys) are stored only as hashes
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

// ---------- enums ----------

export const userStatus = pgEnum('user_status', ['active', 'suspended', 'deleted']);
export const planKind = pgEnum('plan_kind', ['free', 'premium']);
export const billingPeriod = pgEnum('billing_period', ['monthly', 'annual']);
export const subscriptionStatus = pgEnum('subscription_status', ['active', 'cancelled', 'expired']);
export const otpStatus = pgEnum('otp_status', ['pending', 'used', 'superseded', 'locked']);
export const adminRole = pgEnum('admin_role', ['owner', 'support', 'analyst', 'finance', 'viewer']);
export const adminStatus = pgEnum('admin_status', ['invited', 'active', 'disabled']);
export const paymentStatus = pgEnum('payment_status', ['success', 'failed', 'refunded']);
export const signalType = pgEnum('signal_type', ['signal', 'tip']);
export const signalDirection = pgEnum('signal_direction', ['BUY', 'SELL']);
export const signalStatus = pgEnum('signal_status', ['live', 'closed', 'expired', 'educational', 'rejected']);
export const outcomeResult = pgEnum('outcome_result', ['tp_hit', 'sl_hit', 'expired', 'cancelled', 'not_filled']);
export const orderType = pgEnum('order_type', ['market', 'buy_limit', 'sell_limit', 'buy_stop', 'sell_stop']);

/**
 * How a trade is to be placed and how long it stays valid (src/signals/orders.ts). Null on signals
 * sent before order types existed: those keep the rules they were sent under.
 */
const orderColumns = () => ({
  orderType: orderType('order_type'),
  /** the price when the trade was sent, which set its order type */
  refPrice: numeric('ref_price', { precision: 18, scale: 8 }),
  /** after this, a trade whose entry was not reached is no longer valid to place */
  validUntil: timestamp('valid_until', { withTimezone: true }),
  /** when an hourly candle first traded through the entry */
  filledAt: timestamp('filled_at', { withTimezone: true }),
  /** close of the latest complete hourly candle, and when it was checked */
  lastPrice: numeric('last_price', { precision: 18, scale: 8 }),
  checkedAt: timestamp('checked_at', { withTimezone: true })
});

// ---------- accounts ----------

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    legacyId: text('legacy_id').unique(), // USER_… id from the Google Sheet
    email: text('email').notNull(),
    name: text('name').notNull().default(''),
    phone: text('phone'),
    status: userStatus('status').notNull().default('active'),
    /** false after the user unsubscribes from signal and tip emails (login codes still go out) */
    signalEmails: boolean('signal_emails').notNull().default(true),
    /** Premium signal texts to `phone` (opt-out) */
    signalSms: boolean('signal_sms').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true })
  },
  t => [uniqueIndex('users_email_lower_uq').on(sql`lower(${t.email})`)]
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(), // sha256 of the cookie value
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    userAgent: text('user_agent'),
    ip: text('ip')
  },
  t => [index('sessions_user_idx').on(t.userId)]
);

export const otpCodes = pgTable(
  'otp_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    status: otpStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
  },
  t => [
    // only one code per user can be pending at a time
    uniqueIndex('otp_one_pending_per_user_uq').on(t.userId).where(sql`${t.status} = 'pending'`),
    check('otp_attempts_range', sql`${t.attempts} between 0 and 5`)
  ]
);

// ---------- billing ----------

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    plan: planKind('plan').notNull(),
    billing: billingPeriod('billing'),
    status: subscriptionStatus('status').notNull().default('active'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    paystackSubscriptionCode: text('paystack_subscription_code').unique(),
    /** Paystack's per-subscription token, required to cancel it through their API */
    paystackEmailToken: text('paystack_email_token'),
    createdAt: createdAt(),
    updatedAt: updatedAt()
  },
  t => [
    // one current subscription per user (expired ones are history)
    uniqueIndex('subscriptions_one_current_uq')
      .on(t.userId)
      .where(sql`${t.status} in ('active', 'cancelled')`),
    // premium always has a billing period and an end date; free has neither
    check(
      'subscriptions_premium_shape',
      sql`(${t.plan} = 'premium' and ${t.billing} is not null and ${t.expiresAt} is not null)
          or (${t.plan} = 'free' and ${t.billing} is null)`
    )
  ]
);

/**
 * Renewal reminders sent (or being sent) for a subscription period. One row per subscription,
 * kind and period end, so each reminder goes once per period; a renewal moves expires_at and
 * starts a new set.
 */
export const billingReminders = pgTable(
  'billing_reminders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** '7d' (annual only), '3d', '1d' before the end; 'ended' after it */
    kind: text('kind').notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    sms: boolean('sms').notNull().default(false),
    createdAt: createdAt()
  },
  t => [uniqueIndex('billing_reminders_once_uq').on(t.subscriptionId, t.kind, t.periodEnd)]
);

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    provider: text('provider').notNull().default('paystack'),
    reference: text('reference').notNull(),
    amountMinor: integer('amount_minor').notNull(), // pesewas
    currency: text('currency').notNull(),
    status: paymentStatus('status').notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    raw: jsonb('raw'),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('payments_provider_reference_uq').on(t.provider, t.reference),
    check('payments_amount_positive', sql`${t.amountMinor} > 0`),
    check('payments_currency_iso', sql`${t.currency} ~ '^[A-Z]{3}$'`)
  ]
);

export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').notNull(),
    eventKey: text('event_key').notNull(), // e.g. "charge.success:<reference>"
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    error: text('error')
  },
  t => [uniqueIndex('webhook_events_provider_key_uq').on(t.provider, t.eventKey)]
);

// ---------- signals ----------

export const signals = pgTable(
  'signals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    legacyId: text('legacy_id').unique(), // SIG_… / TIP_… id from the Google Sheet
    type: signalType('type').notNull(),
    pair: text('pair'),
    direction: signalDirection('direction'),
    entry: numeric('entry', { precision: 18, scale: 8 }),
    stopLoss: numeric('stop_loss', { precision: 18, scale: 8 }),
    takeProfit: numeric('take_profit', { precision: 18, scale: 8 }),
    confidence: integer('confidence'),
    title: text('title'),
    insight: text('insight').notNull().default(''),
    generator: text('generator').notNull(), // 'smc', 'gemini_legacy', 'agents_v1', …
    /** What the signal was based on: setup score, confluence factors, R:R, pips, model, data time */
    analysis: jsonb('analysis'),
    status: signalStatus('status').notNull(),
    ...orderColumns(),
    createdAt: createdAt()
  },
  t => [
    index('signals_created_idx').on(t.createdAt),
    check('signals_confidence_range', sql`${t.confidence} is null or ${t.confidence} between 0 and 100`),
    // Every trade signal has valid levels: the "100% Signals with SL & TP" guarantee.
    // The explicit IS NOT NULLs matter: a CHECK only rejects FALSE, and `NULL > 0` is NULL,
    // so without them a signal with no stop loss would pass.
    check(
      'signals_trade_levels',
      sql`${t.type} = 'tip' or (
            ${t.pair} is not null and ${t.direction} is not null
            and ${t.entry} is not null and ${t.stopLoss} is not null and ${t.takeProfit} is not null
            and ${t.entry} > 0 and ${t.stopLoss} > 0 and ${t.takeProfit} > 0
            and (
              (${t.direction} = 'BUY'  and ${t.stopLoss} < ${t.entry} and ${t.entry} < ${t.takeProfit})
              or
              (${t.direction} = 'SELL' and ${t.takeProfit} < ${t.entry} and ${t.entry} < ${t.stopLoss})
            )
            and abs(${t.takeProfit} - ${t.entry}) >= abs(${t.entry} - ${t.stopLoss})
          )`
    )
  ]
);

/** Filled by the Outcome Tracker (P2-08) from real prices. One row per closed signal. */
export const signalOutcomes = pgTable('signal_outcomes', {
  signalId: uuid('signal_id')
    .primaryKey()
    .references(() => signals.id, { onDelete: 'cascade' }),
  result: outcomeResult('result').notNull(),
  exitPrice: numeric('exit_price', { precision: 18, scale: 8 }),
  pips: numeric('pips', { precision: 12, scale: 1 }),
  closedAt: timestamp('closed_at', { withTimezone: true }).notNull()
});

/** Which users a signal was delivered to, and how (for free-plan limits and audits). */
export const signalDeliveries = pgTable(
  'signal_deliveries',
  {
    signalId: uuid('signal_id')
      .notNull()
      .references(() => signals.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(), // 'email', 'sms', 'telegram', …
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow()
  },
  t => [primaryKey({ columns: [t.signalId, t.userId, t.channel] })]
);

// ---------- admin back office (P5) ----------

/**
 * Admins are member accounts with a role. An admin logs in with an email code, then a code from an
 * authenticator app; the app's secret is stored encrypted and recovery codes only as hashes.
 */
export const admins = pgTable(
  'admins',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: adminRole('role').notNull(),
    status: adminStatus('status').notNull().default('invited'),
    /** AES-GCM sealed TOTP secret; set when enrolment starts, trusted once totpEnabledAt is set */
    totpSecretEnc: text('totp_secret_enc'),
    totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true }),
    /** last TOTP time step accepted: each code works once */
    totpLastStep: bigint('totp_last_step', { mode: 'number' }),
    /** sha256 of each unused recovery code */
    recoveryHashes: jsonb('recovery_hashes').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    failedTotp: integer('failed_totp').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    invitedBy: uuid('invited_by'),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt()
  },
  t => [check('admins_failed_totp_range', sql`${t.failedTotp} between 0 and 10`)]
);

/**
 * Admin sessions, separate from member sessions. A session is "pending" (email code passed, waiting
 * for the authenticator code) until mfaAt is set. stepUpAt marks a fresh authenticator code for
 * sensitive actions.
 */
export const adminSessions = pgTable(
  'admin_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    adminId: uuid('admin_id')
      .notNull()
      .references(() => admins.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    mfaAt: timestamp('mfa_at', { withTimezone: true }),
    stepUpAt: timestamp('step_up_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    userAgent: text('user_agent'),
    ip: text('ip')
  },
  t => [index('admin_sessions_admin_idx').on(t.adminId)]
);

/** Operational switches the admin changes (P5-06), e.g. signals_paused. One row per key. */
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedByAdminId: uuid('updated_by_admin_id').references(() => admins.id, { onDelete: 'set null' })
});

// ---------- operations ----------

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** set when an admin did it (P5-03) */
    actorAdminId: uuid('actor_admin_id').references(() => admins.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    details: jsonb('details'),
    createdAt: createdAt()
  },
  t => [index('audit_log_created_idx').on(t.createdAt), index('audit_log_admin_idx').on(t.actorAdminId)]
);

/** Phase 3 public /v1 API keys. Only a hash is stored; `prefix` identifies the key in the UI. */
export const apiKeys = pgTable('api_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  prefix: text('prefix').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  scopes: text('scopes').array().notNull().default(sql`'{}'::text[]`),
  createdAt: createdAt(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true })
});

// ---------- Grok research bot (shadow) ----------

export const shadowStatus = pgEnum('shadow_status', ['open', 'rejected', 'closed']);

/**
 * One report from the Grok Bot routine: its per-pair news analysis and what it proposed. Shadow
 * only: nothing here is sent to members or shown outside the admin.
 */
export const grokReports = pgTable(
  'grok_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** the bot's own generatedAt, if it gave one */
    generatedAt: timestamp('generated_at', { withTimezone: true }),
    /** [{pair, bias, conviction, events, reasons, sources}] as validated */
    analysis: jsonb('analysis').notNull(),
    proposed: integer('proposed').notNull(),
    accepted: integer('accepted').notNull(),
    createdAt: createdAt()
  },
  t => [index('grok_reports_created_idx').on(t.createdAt)]
);

/**
 * Trades the Grok Bot proposed. Accepted ones are scored by the outcome tracker's own rules
 * (decideOutcome) into result/pips; rejected ones keep the reason. Kept apart from `signals` so a
 * shadow trade can never reach a member's history, email or SMS.
 */
export const shadowSignals = pgTable(
  'shadow_signals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reportId: uuid('report_id')
      .notNull()
      .references(() => grokReports.id, { onDelete: 'cascade' }),
    source: text('source').notNull(), // 'grok_bot'
    pair: text('pair').notNull(),
    direction: signalDirection('direction').notNull(),
    entry: numeric('entry', { precision: 18, scale: 8 }).notNull(),
    stopLoss: numeric('stop_loss', { precision: 18, scale: 8 }).notNull(),
    takeProfit: numeric('take_profit', { precision: 18, scale: 8 }).notNull(),
    confidence: integer('confidence'),
    reason: text('reason').notNull().default(''),
    /** live price, distance, R:R at the time it was checked */
    check: jsonb('check'),
    status: shadowStatus('status').notNull(),
    rejectReason: text('reject_reason'),
    result: outcomeResult('result'),
    exitPrice: numeric('exit_price', { precision: 18, scale: 8 }),
    pips: numeric('pips', { precision: 12, scale: 1 }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    ...orderColumns(),
    createdAt: createdAt()
  },
  t => [index('shadow_signals_created_idx').on(t.createdAt), index('shadow_signals_status_idx').on(t.status)]
);

// ---------- auto-trading (Premium) ----------

export const tradingPlatform = pgEnum('trading_platform', ['mt5']);
export const executionStatus = pgEnum('execution_status', ['sent', 'placed', 'filled', 'skipped', 'failed', 'closed', 'cancelled']);

/**
 * A member's MetaTrader account, connected through the Auralis Expert Advisor (EA) the member runs
 * in their own terminal. Auralis never holds broker logins: the EA authenticates with a key that is
 * stored here only as a hash, asks for new signals and places trades itself. Broker details are
 * what the EA reports, for display.
 */
export const tradingAccounts = pgTable(
  'trading_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    platform: tradingPlatform('platform').notNull().default('mt5'),
    keyHash: text('key_hash').notNull().unique(),
    keyPrefix: text('key_prefix').notNull(),
    /** the member's on/off switch; signals published before enabledAt are never executed */
    enabled: boolean('enabled').notNull().default(false),
    enabledAt: timestamp('enabled_at', { withTimezone: true }),
    /** when the member accepted the auto-trading risk notice */
    consentAt: timestamp('consent_at', { withTimezone: true }),
    /** pairs, sizing, limits: see src/autotrade/settings.ts */
    settings: jsonb('settings').notNull(),
    // reported by the EA
    broker: text('broker'),
    /** once boundAt is set, server and login are the MT5 account the key is locked to */
    server: text('server'),
    login: text('login'),
    /**
     * The key lock: set when the first MT5 account checks in with this key. From then on a terminal
     * logged into any other login or server is refused. A new key clears it (server and login stay,
     * so the same account picking up the new key keeps tracking its open trades). Also where trade
     * tracking starts: now when an account takes the key, the epoch when the same account re-takes it.
     */
    boundAt: timestamp('bound_at', { withTimezone: true }),
    /** the last terminal refused by the lock, shown to the member */
    refusedLogin: text('refused_login'),
    refusedServer: text('refused_server'),
    refusedAt: timestamp('refused_at', { withTimezone: true }),
    accountType: text('account_type'), // 'demo' | 'real' | 'contest'
    currency: text('currency'),
    balance: numeric('balance', { precision: 18, scale: 2 }),
    equity: numeric('equity', { precision: 18, scale: 2 }),
    eaVersion: text('ea_version'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    revokedAt: timestamp('revoked_at', { withTimezone: true })
  },
  t => [index('trading_accounts_user_idx').on(t.userId)]
);

/** What happened to one signal on one connected account. One row per account and signal. */
export const tradeExecutions = pgTable(
  'trade_executions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => tradingAccounts.id, { onDelete: 'cascade' }),
    signalId: uuid('signal_id')
      .notNull()
      .references(() => signals.id, { onDelete: 'cascade' }),
    status: executionStatus('status').notNull(),
    reason: text('reason'),
    ticket: text('ticket'),
    lots: numeric('lots', { precision: 12, scale: 2 }),
    price: numeric('price', { precision: 18, scale: 8 }),
    profit: numeric('profit', { precision: 18, scale: 2 }),
    createdAt: createdAt(),
    updatedAt: updatedAt()
  },
  t => [uniqueIndex('trade_executions_account_signal_uq').on(t.accountId, t.signalId), index('trade_executions_created_idx').on(t.createdAt)]
);

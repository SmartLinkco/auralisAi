import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { reminderKind, runRenewalReminders, whenText } from '../../src/billing/reminders.js';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { createTestApp, createTestDb, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
let texts: Array<{ to: string[]; body: string }>;
const HOUR = 3600_000;
const DAY = 24 * HOUR;

beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});
beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  t = createTestApp(db); // 2026-12-05 12:00 GMT
  texts = [];
  t.deps.sms = {
    send: async (to, body) => {
      texts.push({ to, body });
      return {};
    }
  };
});

/** A member whose Premium ends at `endsAt`; paid by mobile money unless `card` is given. */
async function member(endsAt: Date, o: { email?: string; billing?: 'monthly' | 'annual'; card?: 'renews' | 'cancelled'; sms?: boolean } = {}) {
  const email = o.email ?? 'ama@example.com';
  await t.call('/auth/signup', { body: { email, name: 'Ama Mensah', phone: '0241234567' } });
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  if (o.sms === false) await db.update(schema.users).set({ signalSms: false }).where(eq(schema.users.id, u!.id));
  await db
    .update(schema.subscriptions)
    .set({
      plan: 'premium',
      billing: o.billing ?? 'monthly',
      expiresAt: endsAt,
      status: o.card === 'cancelled' ? 'cancelled' : 'active',
      paystackSubscriptionCode: o.card ? `SUB_${u!.id.slice(0, 8)}` : null
    })
    .where(eq(schema.subscriptions.userId, u!.id));
  t.outbox.length = 0; // drop the welcome email
  return u!;
}

const at = (iso: string) => new Date(iso);
const run = () => runRenewalReminders(t.deps);
const setTime = (iso: string) => t.advance(new Date(iso).getTime() - t.deps.now().getTime());

describe('renewal reminders', () => {
  it('reminds a mobile money member at 3 days and 1 day (with SMS), then says it ended, once each', async () => {
    await member(at('2026-12-08T10:00:00Z'));

    expect(await run()).toMatchObject({ sent: 1, sms: 0 }); // 70 hours left
    expect(t.outbox[0]!.subject).toBe('Your Auralis Premium ends in 3 days');
    expect(t.outbox[0]!.text).toContain('Mobile money payments don’t renew automatically.');
    expect(t.outbox[0]!.text).toContain('https://auralis.test/dashboard?upgrade=monthly');
    expect(t.outbox[0]!.text).toContain('Tue 8 Dec at 10:00 GMT');
    expect(await run()).toMatchObject({ sent: 0 }); // once per period

    setTime('2026-12-07T08:00:00Z'); // 26 hours left
    expect(await run()).toMatchObject({ sent: 1, sms: 1 });
    expect(t.outbox[1]!.subject).toBe('Your Auralis Premium ends tomorrow');
    expect(texts).toEqual([{ to: ['+233241234567'], body: 'Your Auralis Premium ends tomorrow, Tue 8 Dec. Extend it here: https://auralis.test/dashboard?upgrade=monthly' }]);
    expect(texts[0]!.body.length).toBeLessThanOrEqual(160);

    setTime('2026-12-08T11:00:00Z');
    expect(await run()).toMatchObject({ sent: 1, sms: 0 });
    expect(t.outbox[2]!.subject).toBe('Your Auralis Premium has ended');
    expect(t.outbox[2]!.text).toContain('now on the Free plan');
    expect(await run()).toMatchObject({ sent: 0 });

    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'renewal_reminders'));
    expect(audit).toHaveLength(3);
  });

  it('sends nothing at night', async () => {
    await member(at('2026-12-07T10:00:00Z'));
    setTime('2026-12-05T21:00:00Z');
    expect(await run()).toMatchObject({ outcome: 'quiet_hours', sent: 0 });
    setTime('2026-12-06T07:59:00Z');
    expect(await run()).toMatchObject({ outcome: 'quiet_hours' });
    setTime('2026-12-06T08:00:00Z');
    expect(await run()).toMatchObject({ sent: 1 });
  });

  it('leaves renewing card plans alone, and says so if the renewal fails', async () => {
    await member(at('2026-12-07T10:00:00Z'), { card: 'renews' });
    expect(await run()).toMatchObject({ sent: 0 });
    setTime('2026-12-07T19:00:00Z'); // 9 hours after the end: Paystack may still be renewing
    expect(await run()).toMatchObject({ sent: 0 });
    setTime('2026-12-08T09:00:00Z');
    expect(await run()).toMatchObject({ sent: 1 });
    expect(t.outbox[0]!.subject).toBe('We couldn’t renew your Auralis Premium');
    expect(t.outbox[0]!.text).toContain('Your card renewal didn’t go through');
  });

  it('reminds members who cancelled card renewal, saying why', async () => {
    await member(at('2026-12-07T10:00:00Z'), { card: 'cancelled' });
    expect(await run()).toMatchObject({ sent: 1 });
    expect(t.outbox[0]!.text).toContain('You cancelled your card renewal');
  });

  it('starts again after a renewal, for the new period', async () => {
    const u = await member(at('2026-12-07T10:00:00Z'));
    expect(await run()).toMatchObject({ sent: 1 });
    const next = new Date(at('2026-12-07T10:00:00Z').getTime() + 30 * DAY);
    await db.update(schema.subscriptions).set({ expiresAt: next }).where(eq(schema.subscriptions.userId, u.id));
    setTime('2026-12-07T12:00:00Z');
    expect(await run()).toMatchObject({ sent: 0 });
    setTime('2027-01-04T12:00:00Z'); // 2 days before the new end
    expect(await run()).toMatchObject({ sent: 1 });
    expect(t.outbox[1]!.subject).toBe('Your Auralis Premium ends in 2 days');
  });

  it('tries a failed email again next run, and alerts', async () => {
    await member(at('2026-12-07T10:00:00Z'));
    t.mailer.fail = true;
    expect(await run()).toMatchObject({ sent: 0, failed: 1 });
    expect(t.alerts.map(a => a.kind)).toEqual(['renewal_reminders']);
    t.mailer.fail = false;
    expect(await run()).toMatchObject({ sent: 1, failed: 0 });
  });

  it('gives annual plans a 7-day notice too, and mentions auto-trading when it is on', async () => {
    const u = await member(at('2026-12-11T10:00:00Z'), { billing: 'annual' });
    await member(at('2026-12-11T10:00:00Z'), { email: 'kofi@example.com' }); // monthly: nothing yet
    expect(await run()).toMatchObject({ sent: 1 });
    expect(t.outbox[0]!.to).toBe('ama@example.com');
    expect(t.outbox[0]!.text).toContain('https://auralis.test/dashboard?upgrade=annual');
    expect(t.outbox[0]!.text).toContain('GH₵2,870.40 for a year');

    await db.insert(schema.tradingAccounts).values({ userId: u.id, label: 'Exness', keyHash: 'h', keyPrefix: 'aur_x', settings: {}, enabled: true });
    setTime('2026-12-09T12:00:00Z');
    await run();
    const ama = t.outbox.filter(m => m.to === 'ama@example.com').at(-1)!;
    expect(ama.text).toContain('Auto-trading on your connected accounts stops with it.');
  });

  it('skips SMS for members who turned signal SMS off, and ignores old or suspended members', async () => {
    await member(at('2026-12-06T10:00:00Z'), { sms: false });
    expect(await run()).toMatchObject({ sent: 1, sms: 0 });

    await member(at('2026-12-01T10:00:00Z'), { email: 'old@example.com' }); // ended 4 days ago
    const s = await member(at('2026-12-06T10:00:00Z'), { email: 'sus@example.com' });
    await db.update(schema.users).set({ status: 'suspended' }).where(eq(schema.users.id, s.id));
    expect(await run()).toMatchObject({ sent: 0 });
  });

  it('is behind the cron secret', async () => {
    expect((await t.call('/cron/reminders', { method: 'POST' })).status).toBe(503);
    t.deps.cronSecret = 'cron-test';
    expect((await t.call('/cron/reminders', { method: 'POST' })).status).toBe(401);
    const ok = await t.app.request('/api/v2/cron/reminders', { method: 'POST', headers: { Authorization: 'Bearer cron-test' } });
    expect(await ok.json()).toMatchObject({ ok: true, outcome: 'ran' });
  });
});

describe('helpers', () => {
  it('picks the most urgent reminder, by plan type', () => {
    const now = at('2026-12-05T12:00:00Z');
    const sub = (hoursLeft: number, o: Partial<{ status: string; billing: string; code: string | null }> = {}) => ({
      status: o.status ?? 'active',
      billing: o.billing ?? 'monthly',
      paystackSubscriptionCode: o.code ?? null,
      expiresAt: new Date(now.getTime() + hoursLeft * HOUR)
    });
    expect(reminderKind(sub(100), now)).toBeNull();
    expect(reminderKind(sub(100, { billing: 'annual' }), now)).toBe('7d');
    expect(reminderKind(sub(72), now)).toBe('3d');
    expect(reminderKind(sub(30), now)).toBe('1d');
    expect(reminderKind(sub(-1), now)).toBe('ended');
    expect(reminderKind(sub(-73), now)).toBeNull();
    expect(reminderKind(sub(20, { code: 'SUB_1' }), now)).toBeNull();
    expect(reminderKind(sub(20, { code: 'SUB_1', status: 'cancelled' }), now)).toBe('1d');
    expect(reminderKind(sub(-11, { code: 'SUB_1' }), now)).toBeNull();
    expect(reminderKind(sub(-13, { code: 'SUB_1' }), now)).toBe('ended');
  });

  it('says today, tomorrow or in N days by Ghana calendar', () => {
    const now = at('2026-12-05T22:00:00Z');
    expect(whenText(at('2026-12-05T23:30:00Z'), now)).toBe('today');
    expect(whenText(at('2026-12-06T01:00:00Z'), now)).toBe('tomorrow');
    expect(whenText(at('2026-12-08T09:00:00Z'), now)).toBe('in 3 days');
  });
});

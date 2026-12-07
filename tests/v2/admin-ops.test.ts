import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Role } from '../../src/admin/auth.js';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { loginAdmin, makeAdmin } from './adminHelpers.js';
import { createTestApp, createTestDb, sessionCookie, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
const DAY = 864e5;
const MIN = 60_000;

beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});

beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  t = createTestApp(db);
});

async function member(email = 'ama@example.com') {
  const [u] = await db.insert(schema.users).values({ email, name: 'Ama', phone: '+233241234567' }).returning();
  await db.insert(schema.subscriptions).values({ userId: u!.id, plan: 'free' });
  return u!.id;
}

const sub = async (userId: string) =>
  (await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId))).find(s => s.status !== 'expired')!;

const audits = (action: string) => db.select().from(schema.auditLog).where(eq(schema.auditLog.action, action));

async function as(role: Role) {
  await makeAdmin(db, `${role}@team.test`, role);
  return loginAdmin(t, `${role}@team.test`);
}

describe('member profile', () => {
  it('shows plan and history; payments hidden from support', async () => {
    const id = await member();
    await db.insert(schema.payments).values({ userId: id, reference: 'r1', amountMinor: 29900, currency: 'GHS', status: 'success', paidAt: t.deps.now() });
    const sup = await as('support');
    const fin = await as('finance');
    const a = (await (await t.call(`/admin/members/${id}`, { cookie: sup.cookie })).json()) as { payments: unknown; member: { email: string } };
    const b = (await (await t.call(`/admin/members/${id}`, { cookie: fin.cookie })).json()) as { payments: unknown[] };
    expect(a.member.email).toBe('ama@example.com');
    expect(a.payments).toBeNull();
    expect(b.payments).toHaveLength(1);
  });

  it('analysts cannot see members', async () => {
    const id = await member();
    const an = await as('analyst');
    expect((await t.call(`/admin/members/${id}`, { cookie: an.cookie })).status).toBe(403);
  });

  it('404 for bad and unknown ids', async () => {
    const o = await as('owner');
    expect((await t.call('/admin/members/not-a-uuid', { cookie: o.cookie })).status).toBe(404);
    expect((await t.call('/admin/members/00000000-0000-4000-8000-000000000000', { cookie: o.cookie })).status).toBe(404);
  });
});

describe('editing members', () => {
  it('support edits details, phone is normalised, before/after audited', async () => {
    const id = await member();
    const sup = await as('support');
    const res = await t.call(`/admin/members/${id}`, { cookie: sup.cookie, method: 'PATCH', body: { name: 'Ama M', phone: '024 765 4321', signalSms: false } });
    expect(res.status).toBe(200);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, id));
    expect(u!.name).toBe('Ama M');
    expect(u!.phone).toBe('+233247654321');
    const [log] = await audits('admin.member_edited');
    expect(log!.details).toMatchObject({ userId: id, before: { name: 'Ama', phone: '+233241234567' }, after: { name: 'Ama M' } });
  });

  it('viewers and finance cannot edit', async () => {
    const id = await member();
    for (const role of ['viewer', 'finance'] as Role[]) {
      const x = await as(role);
      expect((await t.call(`/admin/members/${id}`, { cookie: x.cookie, method: 'PATCH', body: { name: 'X' } })).status).toBe(403);
    }
  });

  it('resends a login code the member can use', async () => {
    const id = await member();
    const sup = await as('support');
    expect((await t.call(`/admin/members/${id}/resend-code`, { cookie: sup.cookie, method: 'POST' })).status).toBe(200);
    expect(t.outbox.at(-1)!.to).toBe('ama@example.com');
    const login = await t.call('/auth/verify-code', { body: { email: 'ama@example.com', code: t.lastCode() } });
    expect(login.status).toBe(200);
  });
});

describe('granting Premium', () => {
  it('support can give up to 7 days, with a reason', async () => {
    const id = await member();
    const sup = await as('support');
    expect((await t.call(`/admin/members/${id}/premium`, { cookie: sup.cookie, body: { days: 7 } })).status).toBe(400);
    expect((await t.call(`/admin/members/${id}/premium`, { cookie: sup.cookie, body: { days: 7, reason: 'Missed signals during outage' } })).status).toBe(200);
    const s = await sub(id);
    expect(s.plan).toBe('premium');
    expect(s.expiresAt!.getTime()).toBe(t.deps.now().getTime() + 7 * DAY);
    expect((await t.call(`/admin/members/${id}/premium`, { cookie: sup.cookie, body: { days: 8, reason: 'More please' } })).status).toBe(403);
  });

  it('extends on top of the time left', async () => {
    const id = await member();
    const o = await as('owner');
    await t.call(`/admin/members/${id}/premium`, { cookie: o.cookie, body: { days: 5, reason: 'Goodwill gesture' } });
    await t.call(`/admin/members/${id}/premium`, { cookie: o.cookie, body: { days: 5, reason: 'Goodwill gesture' } });
    expect((await sub(id)).expiresAt!.getTime()).toBe(t.deps.now().getTime() + 10 * DAY);
  });

  it('owner grants over 7 days only with a fresh authenticator code', async () => {
    const id = await member();
    const o = await as('owner');
    t.advance(6 * MIN);
    const body = { days: 365, reason: 'Annual prize winner' };
    const r1 = await t.call(`/admin/members/${id}/premium`, { cookie: o.cookie, body });
    expect(((await r1.json()) as { error: string }).error).toBe('step_up_required');
    await o.stepUp();
    expect((await t.call(`/admin/members/${id}/premium`, { cookie: o.cookie, body })).status).toBe(200);
    const s = await sub(id);
    expect(s.billing).toBe('annual');
    const [log] = await audits('admin.premium_granted');
    expect(log!.details).toMatchObject({ userId: id, days: 365, reason: 'Annual prize winner' });
    expect(log!.actorAdminId).not.toBeNull();
  });
});

describe('suspend, restore, delete', () => {
  it('suspending logs the member out and blocks login; restore lets them back', async () => {
    const id = await member();
    await t.call('/auth/request-code', { body: { email: 'ama@example.com' } });
    const memberCookie = sessionCookie(await t.call('/auth/verify-code', { body: { email: 'ama@example.com', code: t.lastCode() } }))!;
    const sup = await as('support');
    expect((await t.call(`/admin/members/${id}/suspend`, { cookie: sup.cookie, body: { reason: 'Chargeback dispute' } })).status).toBe(200);
    expect((await t.call('/me', { cookie: memberCookie })).status).toBe(401);
    const before = t.outbox.length;
    t.advance(2 * MIN);
    await t.call('/auth/request-code', { body: { email: 'ama@example.com' } });
    expect(t.outbox.length).toBe(before);
    expect((await t.call(`/admin/members/${id}/restore`, { cookie: sup.cookie, body: { reason: 'Dispute resolved' } })).status).toBe(200);
    await t.call('/auth/request-code', { body: { email: 'ama@example.com' } });
    expect(t.outbox.length).toBe(before + 1);
  });

  it('only the owner deletes, with a fresh code, and personal data goes', async () => {
    const id = await member();
    const sup = await as('support');
    expect((await t.call(`/admin/members/${id}/delete`, { cookie: sup.cookie, body: { reason: 'Asked by email' } })).status).toBe(403);
    const o = await as('owner');
    t.advance(6 * MIN);
    expect((await t.call(`/admin/members/${id}/delete`, { cookie: o.cookie, body: { reason: 'Asked by email' } })).status).toBe(403);
    await o.stepUp();
    expect((await t.call(`/admin/members/${id}/delete`, { cookie: o.cookie, body: { reason: 'Asked by email' } })).status).toBe(200);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, id));
    expect(u!.status).toBe('deleted');
    expect(u!.phone).toBeNull();
    expect((await audits('admin.member_deleted'))[0]!.details).toMatchObject({ userId: id, reason: 'Asked by email' });
  });

  it('member self-delete still works as before', async () => {
    await member();
    await t.call('/auth/request-code', { body: { email: 'ama@example.com' } });
    const cookie = sessionCookie(await t.call('/auth/verify-code', { body: { email: 'ama@example.com', code: t.lastCode() } }))!;
    expect((await t.call('/me/delete', { cookie, method: 'POST' })).status).toBe(200);
    expect(await audits('account_deleted')).toHaveLength(1);
  });
});

describe('signals control', () => {
  it('pause stops the hourly run, resume restarts it, both audited', async () => {
    t.deps.cronSecret = 'cron';
    const an = await as('analyst');
    expect((await t.call('/admin/signals/pause', { cookie: an.cookie, body: { reason: 'NFP week volatility' } })).status).toBe(200);
    const cron = await t.app.request('/api/v2/cron/signals', { method: 'POST', headers: { authorization: 'Bearer cron' } });
    expect(((await cron.json()) as { outcome: string }).outcome).toBe('paused');
    const state = (await (await t.call('/admin/signals', { cookie: an.cookie })).json()) as { schedule: { paused: boolean; reason: string } };
    expect(state.schedule).toMatchObject({ paused: true, reason: 'NFP week volatility' });
    expect((await t.call('/admin/signals/pause', { cookie: an.cookie, body: { reason: 'again again' } })).status).toBe(409);
    expect((await t.call('/admin/signals/resume', { cookie: an.cookie, body: { reason: 'Volatility over' } })).status).toBe(200);
    const cron2 = await t.app.request('/api/v2/cron/signals', { method: 'POST', headers: { authorization: 'Bearer cron' } });
    expect(((await cron2.json()) as { outcome: string }).outcome).toBe('not_configured');
    expect(await audits('admin.signals_paused')).toHaveLength(1);
    expect(await audits('admin.signals_resumed')).toHaveLength(1);
  });

  it('run now: analyst or owner only, refused while the market is closed', async () => {
    t.deps.marketData = { hourly: async () => { throw new Error('Twelve Data error: 429'); } };
    t.deps.ai = { model: 'x', propose: async () => { throw new Error('unused'); } };
    const an = await as('analyst');
    const sup = await as('support');
    expect((await t.call('/admin/signals/run', { cookie: sup.cookie, method: 'POST' })).status).toBe(403);
    expect(((await (await t.call('/admin/signals/run', { cookie: an.cookie, method: 'POST' })).json()) as { error: string }).error).toBe('market_closed');
  });

  it('run now goes through the job and is audited; a second run within 10 minutes is refused', async () => {
    t.advance(2 * DAY); // the test clock starts Saturday 2026-12-05 12:00 UTC; this is Monday
    t.deps.marketData = { hourly: async () => { throw new Error('Twelve Data error: 429'); } };
    t.deps.ai = { model: 'x', propose: async () => { throw new Error('unused'); } };
    const an = await as('analyst');
    const r = await t.call('/admin/signals/run', { cookie: an.cookie, method: 'POST' });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { result: { outcome: string } }).result.outcome).toBe('failed');
    expect(await audits('signal_job')).toHaveLength(1);
    expect(await audits('admin.signal_run_now')).toHaveLength(1);
    expect((await t.call('/admin/signals/run', { cookie: an.cookie, method: 'POST' })).status).toBe(429);
  });

  it('cancels an open signal once; closed signals cannot be cancelled', async () => {
    const [s] = await db
      .insert(schema.signals)
      .values({ type: 'signal', pair: 'EUR/USD', direction: 'BUY', entry: '1.1', stopLoss: '1.09', takeProfit: '1.12', confidence: 80, generator: 'smc', status: 'live' })
      .returning();
    const an = await as('analyst');
    const v = await as('viewer');
    expect((await t.call(`/admin/signals/${s!.id}/cancel`, { cookie: v.cookie, body: { reason: 'Bad feed price' } })).status).toBe(403);
    expect((await t.call(`/admin/signals/${s!.id}/cancel`, { cookie: an.cookie, body: { reason: 'Bad feed price' } })).status).toBe(200);
    expect((await t.call(`/admin/signals/${s!.id}/cancel`, { cookie: an.cookie, body: { reason: 'Bad feed price' } })).status).toBe(409);
    const [o] = await db.select().from(schema.signalOutcomes);
    expect(o!.result).toBe('cancelled');
    const list = (await (await t.call('/admin/signals', { cookie: v.cookie })).json()) as { signals: Array<{ result: string }> };
    expect(list.signals[0]!.result).toBe('cancelled');
  });
});

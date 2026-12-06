import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { deliverSignal } from '../../src/emails/deliverSignal.js';
import { unsubscribeToken } from '../../src/emails/unsubscribe.js';
import { createTestApp, createTestDb, sessionCookie, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
const DAY = 864e5;

beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});

beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  t = createTestApp(db);
});

// ---------- signup ----------

describe('signup', () => {
  const signup = (body: unknown) => t.call('/auth/signup', { body });

  it('creates a Free account and emails a welcome with a working login code', async () => {
    const res = await signup({ email: 'Efua@Example.com', name: 'Efua', phone: '+233 24 000 0000' });
    expect(res.status).toBe(200);
    const [user] = await db.select().from(schema.users);
    expect(user).toMatchObject({ email: 'efua@example.com', name: 'Efua', phone: '+233240000000', signalEmails: true, signalSms: true });
    const [sub] = await db.select().from(schema.subscriptions);
    expect(sub).toMatchObject({ plan: 'free', status: 'active' });
    expect(t.outbox[0]!.subject).toMatch(/^Welcome to Auralis AI/);

    const login = await t.call('/auth/verify-code', { body: { email: 'efua@example.com', code: t.lastCode() } });
    const me = await (await t.call('/me', { cookie: sessionCookie(login) })).json();
    expect(me).toMatchObject({ plan: 'free', user: { name: 'Efua' } });
  });

  it('answers an existing email the same way and sends a plain login code', async () => {
    const first = await (await signup({ email: 'efua@example.com', name: 'Efua' })).json();
    t.advance(61_000);
    const second = await (await signup({ email: 'EFUA@example.com', name: 'Someone Else' })).json();
    expect(second).toEqual(first);
    expect(await db.select().from(schema.users)).toHaveLength(1);
    expect((await db.select().from(schema.users))[0]!.name).toBe('Efua');
    expect(t.outbox[1]!.subject).toMatch(/is your Auralis AI login code$/);
  });

  it('rejects a missing name or a malformed phone', async () => {
    expect((await signup({ email: 'a@example.com', name: '' })).status).toBe(400);
    expect((await signup({ email: 'a@example.com', name: 'A', phone: 'call me' })).status).toBe(400);
  });

  it('records signups in the audit log', async () => {
    await signup({ email: 'efua@example.com', name: 'Efua' });
    expect((await db.select().from(schema.auditLog)).map(a => a.action)).toEqual(['signup']);
  });
});

// ---------- signal delivery ----------

async function addUser(email: string, opts: { premium?: boolean; signalEmails?: boolean; status?: 'active' | 'suspended' } = {}) {
  const [u] = await db
    .insert(schema.users)
    .values({ email, signalEmails: opts.signalEmails ?? true, status: opts.status ?? 'active' })
    .returning();
  await db.insert(schema.subscriptions).values(
    opts.premium
      ? { userId: u!.id, plan: 'premium', billing: 'monthly', expiresAt: new Date(t.deps.now().getTime() + 30 * DAY) }
      : { userId: u!.id, plan: 'free' }
  );
  return u!;
}

async function addSignal(over: Partial<typeof schema.signals.$inferInsert> = {}) {
  const [s] = await db
    .insert(schema.signals)
    .values({
      type: 'signal', pair: 'XAU/USD', direction: 'SELL', entry: '2650.5', stopLoss: '2660.5', takeProfit: '2625.5',
      confidence: 82, insight: 'Liquidity sweep above the Asian high.', generator: 'test', status: 'live', ...over
    })
    .returning();
  return s!;
}

const recipients = () => t.outbox.map(m => m.to).sort();

describe('deliverSignal', () => {
  it('sends to Premium and Free, never to unsubscribed or suspended users', async () => {
    await addUser('premium@example.com', { premium: true });
    await addUser('free@example.com');
    await addUser('unsub@example.com', { premium: true, signalEmails: false });
    await addUser('suspended@example.com', { premium: true, status: 'suspended' });
    const r = await deliverSignal(t.deps, (await addSignal()).id);
    expect(r).toMatchObject({ sent: 2, failed: 0 });
    expect(recipients()).toEqual(['free@example.com', 'premium@example.com']);
  });

  it('gives Free users only the first trade signal of the day', async () => {
    await addUser('premium@example.com', { premium: true });
    await addUser('free@example.com');
    await deliverSignal(t.deps, (await addSignal()).id);
    t.outbox.length = 0;
    const second = await deliverSignal(t.deps, (await addSignal({ pair: 'EUR/USD', entry: '1.08', stopLoss: '1.09', takeProfit: '1.06' })).id);
    expect(second).toMatchObject({ sent: 1, skippedFreeLimit: 1 });
    expect(recipients()).toEqual(['premium@example.com']);

    t.advance(DAY);
    t.outbox.length = 0;
    await deliverSignal(t.deps, (await addSignal()).id);
    expect(recipients()).toEqual(['free@example.com', 'premium@example.com']);
  });

  it('sends tips to Free users even after their daily signal', async () => {
    await addUser('free@example.com');
    await deliverSignal(t.deps, (await addSignal()).id);
    t.outbox.length = 0;
    await deliverSignal(t.deps, (await addSignal({ type: 'tip', pair: null, direction: null, entry: null, stopLoss: null, takeProfit: null, title: 'Position sizing', status: 'educational' })).id);
    expect(recipients()).toEqual(['free@example.com']);
    expect(t.outbox[0]!.subject).toBe('Auralis tip: Position sizing');
  });

  it('never emails anyone twice for the same signal', async () => {
    await addUser('premium@example.com', { premium: true });
    const s = await addSignal();
    await deliverSignal(t.deps, s.id);
    const again = await deliverSignal(t.deps, s.id);
    expect(again).toMatchObject({ sent: 0, alreadySent: 1 });
    expect(t.outbox).toHaveLength(1);
  });

  it('releases a failed batch so a later run delivers it', async () => {
    await addUser('premium@example.com', { premium: true });
    const s = await addSignal();
    t.mailer.fail = true;
    expect(await deliverSignal(t.deps, s.id)).toMatchObject({ sent: 0, failed: 1 });
    expect(await db.select().from(schema.signalDeliveries)).toHaveLength(0);
    t.mailer.fail = false;
    expect(await deliverSignal(t.deps, s.id)).toMatchObject({ sent: 1 });
  });

  it('sends in batches of at most 100', async () => {
    await db.insert(schema.users).values(Array.from({ length: 150 }, (_, i) => ({ email: `u${i}@example.com` })));
    const r = await deliverSignal(t.deps, (await addSignal()).id);
    expect(r.sent).toBe(150);
    expect(t.mailer.batches).toBe(2);
  });

  it('skips rejected signals', async () => {
    await addUser('premium@example.com', { premium: true });
    await deliverSignal(t.deps, (await addSignal({ status: 'rejected' })).id);
    expect(t.outbox).toHaveLength(0);
  });

  it('escapes AI text in the email and adds one-click unsubscribe headers', async () => {
    const u = await addUser('premium@example.com', { premium: true });
    await deliverSignal(t.deps, (await addSignal({ insight: '<script>alert(1)</script> & more' })).id);
    const mail = t.outbox[0]!;
    expect(mail.subject).toBe('SELL XAU/USD: new Auralis signal');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.text).toContain('Stop loss: 2660.5');
    expect(mail.headers!['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(mail.headers!['List-Unsubscribe']).toContain(`u=${u.id}&t=${unsubscribeToken('test-secret', u.id)}`);
  });
});

// ---------- unsubscribe ----------

describe('unsubscribe', () => {
  it('shows a confirm page on GET without changing anything, and unsubscribes on POST', async () => {
    const u = await addUser('free@example.com');
    const q = `?u=${u.id}&t=${unsubscribeToken('test-secret', u.id)}`;
    const page = await t.call(`/email/unsubscribe${q}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<form method="post"');
    expect((await db.select().from(schema.users).where(eq(schema.users.id, u.id)))[0]!.signalEmails).toBe(true);

    expect((await t.call(`/email/unsubscribe${q}`, { method: 'POST' })).status).toBe(200);
    expect((await db.select().from(schema.users).where(eq(schema.users.id, u.id)))[0]!.signalEmails).toBe(false);
  });

  it("rejects forged links and other users' tokens", async () => {
    const a = await addUser('a@example.com');
    const b = await addUser('b@example.com');
    expect((await t.call(`/email/unsubscribe?u=${a.id}&t=${'0'.repeat(32)}`, { method: 'POST' })).status).toBe(400);
    expect((await t.call(`/email/unsubscribe?u=${a.id}&t=${unsubscribeToken('test-secret', b.id)}`, { method: 'POST' })).status).toBe(400);
    expect((await db.select().from(schema.users)).every(u => u.signalEmails)).toBe(true);
  });
});

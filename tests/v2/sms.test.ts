import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { kalertSms, normalizePhone, SmsError, type SmsSender } from '../../src/services/sms.js';
import { deliverSignalSms, signalSms } from '../../src/sms/deliverSms.js';
import { createTestApp, createTestDb, sessionCookie, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
const DAY = 864e5;
let texts: Array<{ to: string[]; body: string }>;
let failWith: Error | null;

beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});

beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  t = createTestApp(db);
  texts = [];
  failWith = null;
  const fake: SmsSender = {
    send: async (to, body) => {
      if (failWith) throw failWith;
      texts.push({ to, body });
      return { messageId: 'm1' };
    }
  };
  t.deps.sms = fake;
  t.deps.appUrl = 'https://auralis.example.com';
});

async function addUser(email: string, o: { premium?: boolean; phone?: string | null; signalSms?: boolean; expired?: boolean } = {}) {
  const [u] = await db
    .insert(schema.users)
    .values({ email, phone: o.phone === undefined ? '0241234567' : o.phone, signalSms: o.signalSms ?? true })
    .returning();
  await db.insert(schema.subscriptions).values(
    o.premium
      ? { userId: u!.id, plan: 'premium', billing: 'monthly', expiresAt: new Date(t.deps.now().getTime() + (o.expired ? -1 : 30) * DAY) }
      : { userId: u!.id, plan: 'free' }
  );
  return u!;
}

async function addSignal(over: Partial<typeof schema.signals.$inferInsert> = {}) {
  const [s] = await db
    .insert(schema.signals)
    .values({
      type: 'signal', pair: 'EUR/JPY', direction: 'SELL', entry: '174.076', stopLoss: '174.160', takeProfit: '173.467',
      confidence: 92, insight: 'x', generator: 'test', status: 'live', ...over
    })
    .returning();
  return s!;
}

describe('normalizePhone', () => {
  it('turns Ghana local and international forms into +233…', () => {
    expect(normalizePhone('024 123 4567')).toBe('+233241234567');
    expect(normalizePhone('+233 24-123-4567')).toBe('+233241234567');
    expect(normalizePhone('233501234567')).toBe('+233501234567');
    expect(normalizePhone('00447911123456')).toBe('+447911123456');
  });
  it('refuses numbers that cannot be texted', () => {
    // 030… is an Accra landline
    for (const bad of ['', null, '12345', 'call me', '0302123456', '+233302123456', '+233912345678']) {
      expect(normalizePhone(bad as string)).toBeNull();
    }
  });
});

describe('signalSms', () => {
  it('one item per line, prices at the pair precision, a full https link, within one 160-character plain segment', () => {
    const s = signalSms({ pair: 'USD/JPY', direction: 'BUY', entry: '160.35', stopLoss: '160.117', takeProfit: '161.3', confidence: 80 }, 'https://auralis.thetradinghouracademy.live');
    expect(s).toBe(
      ['BUY USD/JPY', 'Entry 160.350', 'SL 160.117', 'TP 161.300', 'Confidence 80%', 'Not advice. Trade at your own risk.', 'https://auralis.thetradinghouracademy.live/dashboard'].join('\n')
    );
    expect(s.length).toBeLessThanOrEqual(160);
    expect(s).toMatch(/^[\x20-\x7e\n]+$/);
    expect(s).not.toMatch(/Auralis /);
    expect(signalSms({ pair: 'EUR/USD', direction: 'SELL', entry: '1.1', stopLoss: '1.103', takeProfit: '1.094', confidence: null }, 'auralis.test/')).toBe(
      ['SELL EUR/USD', 'Entry 1.10000', 'SL 1.10300', 'TP 1.09400', 'Not advice. Trade at your own risk.', 'https://auralis.test/dashboard'].join('\n')
    );
  });
  it('drops the link rather than run over 160 characters', () => {
    const s = signalSms({ pair: 'XAU/USD', direction: 'BUY', entry: '2650.12345', stopLoss: '2640.12345', takeProfit: '2690.12345', confidence: 95 }, 'https://a-very-long-subdomain.thetradinghouracademy.live');
    expect(s.length).toBeLessThanOrEqual(160);
    expect(s).toContain('Not advice');
  });
});

describe('deliverSignalSms', () => {
  it('texts only Premium users with a valid number who have not opted out, once each', async () => {
    await addUser('p1@example.com', { premium: true, phone: '0241234567' });
    await addUser('p2@example.com', { premium: true, phone: '+233 50 123 4567' });
    await addUser('dup@example.com', { premium: true, phone: '024 123 4567' }); // same number as p1
    await addUser('free@example.com', { premium: false });
    await addUser('optout@example.com', { premium: true, signalSms: false });
    await addUser('nophone@example.com', { premium: true, phone: null });
    await addUser('bad@example.com', { premium: true, phone: '12345' });
    await addUser('expired@example.com', { premium: true, expired: true });
    const s = await addSignal();

    const r = await deliverSignalSms(t.deps, s.id);
    expect(r).toMatchObject({ sent: 2, invalidPhone: 1, failed: 0 });
    expect(texts).toHaveLength(1);
    expect(texts[0]!.to.sort()).toEqual(['+233241234567', '+233501234567']);

    expect(await deliverSignalSms(t.deps, s.id)).toMatchObject({ sent: 0, alreadySent: 2 });
    expect(texts).toHaveLength(1);
  });

  it('sends nothing for tips, or when SMS is not configured', async () => {
    await addUser('p1@example.com', { premium: true });
    expect(await deliverSignalSms(t.deps, (await addSignal({ type: 'tip', pair: null, direction: null, entry: null, stopLoss: null, takeProfit: null, confidence: null, title: 'Tip' })).id)).toMatchObject({ sent: 0 });
    t.deps.sms = undefined;
    expect(await deliverSignalSms(t.deps, (await addSignal()).id)).toMatchObject({ sent: 0 });
    expect(texts).toHaveLength(0);
  });

  it('releases the claims of a failed batch so a later run can retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await addUser('p1@example.com', { premium: true });
    const s = await addSignal();
    failWith = new SmsError('Kalert credits used up: Insufficient credits', 402);
    expect(await deliverSignalSms(t.deps, s.id)).toMatchObject({ sent: 0, failed: 1, error: expect.stringMatching(/credits/) });
    failWith = null;
    expect(await deliverSignalSms(t.deps, s.id)).toMatchObject({ sent: 1 });
    vi.restoreAllMocks();
  });
});

describe('kalertSms', () => {
  it('posts the documented request and returns the message id', async () => {
    const calls: Array<[string, RequestInit]> = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return new Response(JSON.stringify({ status: 'QUEUED', messageId: 'abc' }), { status: 202 });
    }) as unknown as typeof fetch;
    const r = await kalertSms('key123', 'AuralisAI', fake).send(['+233241234567'], 'hello');
    expect(r).toEqual({ messageId: 'abc' });
    expect(calls[0]![0]).toBe('https://springback.kalert.net/api/messages/send');
    expect(calls[0]![1].headers).toMatchObject({ 'X-API-Key': 'key123' });
    expect(JSON.parse(String(calls[0]![1].body))).toEqual({ channel: 'SMS', senderName: 'AuralisAI', recipients: ['+233241234567'], body: 'hello' });
  });

  it('explains out-of-credit and rejected-key errors', async () => {
    const answer = (status: number) => (async () => new Response(JSON.stringify({ status, message: 'nope' }), { status })) as unknown as typeof fetch;
    await expect(kalertSms('k', 'AuralisAI', answer(402)).send(['+233241234567'], 'x')).rejects.toThrow(/credits used up/);
    await expect(kalertSms('k', 'AuralisAI', answer(401)).send(['+233241234567'], 'x')).rejects.toThrow(/sender ID is not approved/);
  });

  it('refuses sender IDs over 11 characters', () => {
    expect(() => kalertSms('k', 'AuralisAISignals')).toThrow(/11 characters/);
  });
});

describe('PATCH /me/preferences', () => {
  async function login() {
    await t.call('/auth/signup', { body: { email: 'kofi@example.com', name: 'Kofi' } });
    return sessionCookie(await t.call('/auth/verify-code', { body: { email: 'kofi@example.com', code: t.lastCode() } }));
  }
  const patch = (cookie: string | undefined, body: unknown) => t.call('/me/preferences', { method: 'PATCH', cookie, body });

  it('saves a normalised phone and the SMS/email choices, shown by /me', async () => {
    const cookie = await login();
    const res = await patch(cookie, { phone: '024 123 4567', signalSms: false });
    expect(await res.json()).toEqual({ ok: true, preferences: { phone: '+233241234567', signalEmails: true, signalSms: false } });
    expect(await (await t.call('/me', { cookie })).json()).toMatchObject({ user: { phone: '+233241234567', signalSms: false, createdAt: expect.any(String) } });
    expect(await (await patch(cookie, { phone: null })).json()).toMatchObject({ preferences: { phone: null } });
  });

  it('rejects bad numbers, unknown fields and anonymous calls', async () => {
    const cookie = await login();
    expect((await patch(cookie, { phone: '12345' })).status).toBe(400);
    expect((await patch(cookie, { plan: 'premium' })).status).toBe(400);
    expect((await patch(undefined, { signalSms: false })).status).toBe(401);
  });
});

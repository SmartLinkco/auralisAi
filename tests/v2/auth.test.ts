import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { createTestApp, createTestDb, sessionCookie, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
const EMAIL = 'ama@example.com';
const MIN = 60_000;

beforeAll(async () => {
  const test = await createTestDb();
  client = test.client;
  db = test.db as unknown as Db;
});

beforeEach(async () => {
  await client.exec(`truncate ${TABLES} restart identity cascade`);
  await db.insert(schema.users).values({ email: 'Ama@Example.com', name: 'Ama' });
  t = createTestApp(db);
});

const requestCode = (email = EMAIL, ip?: string) => t.call('/auth/request-code', { body: { email }, ip });
const verify = (code: string | undefined, email = EMAIL) => t.call('/auth/verify-code', { body: { email, code } });

async function login() {
  await requestCode();
  const res = await verify(t.lastCode());
  expect(res.status).toBe(200);
  return sessionCookie(res)!;
}

describe('request-code', () => {
  it('answers the same for unknown emails and sends nothing', async () => {
    const known = await (await requestCode()).json();
    const unknown = await (await requestCode('nobody@example.com')).json();
    expect(unknown).toEqual(known);
    expect(t.outbox).toHaveLength(1);
    expect(t.outbox[0]!.to).toBe('Ama@Example.com');
  });

  it('emails a 6-digit code and stores only a hash of it', async () => {
    await requestCode();
    const code = t.lastCode();
    expect(code).toMatch(/^\d{6}$/);
    const rows = await db.select().from(schema.otpCodes);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.codeHash).not.toContain(code);
    expect(rows[0]!.codeHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects malformed emails', async () => {
    expect((await requestCode('not-an-email')).status).toBe(400);
  });

  it('does not send a second code within 60 seconds', async () => {
    await requestCode();
    t.advance(30_000);
    await requestCode();
    expect(t.outbox).toHaveLength(1);
  });

  it('invalidates the previous code when a new one is sent', async () => {
    await requestCode();
    const first = t.lastCode();
    t.advance(MIN + 1);
    await requestCode();
    expect((await verify(first)).status).toBe(400);
    expect((await verify(t.lastCode())).status).toBe(200);
  });

  it('limits each email to 5 requests an hour', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await requestCode(EMAIL, `198.51.100.${i}`)).status).toBe(200);
    }
    const res = await requestCode(EMAIL, '198.51.100.99');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBeTruthy();
  });

  it('reports a mail failure and leaves no usable code', async () => {
    t.mailer.fail = true;
    expect((await requestCode()).status).toBe(502);
    const [row] = await db.select().from(schema.otpCodes);
    expect(row!.status).toBe('superseded');
  });
});

describe('verify-code', () => {
  it('logs in with a secure HttpOnly session cookie, storing only its hash', async () => {
    await requestCode();
    const res = await verify(t.lastCode(), 'AMA@example.com');
    expect(res.status).toBe(200);
    const header = res.headers.get('set-cookie')!;
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/Secure/i);
    expect(header).toMatch(/SameSite=Lax/i);
    const token = sessionCookie(res)!.split('=')[1]!;
    const [session] = await db.select().from(schema.sessions);
    expect(session!.tokenHash).not.toBe(token);
    expect(session!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('accepts a code only once', async () => {
    await requestCode();
    const code = t.lastCode();
    expect((await verify(code)).status).toBe(200);
    expect((await verify(code)).status).toBe(400);
  });

  it('counts down wrong attempts and locks after 5', async () => {
    await requestCode();
    const code = t.lastCode()!;
    const wrong = code === '000000' ? '111111' : '000000';
    const first = await (await verify(wrong)).json();
    expect(first).toMatchObject({ error: 'invalid_code', attemptsLeft: 4 });
    for (let i = 0; i < 3; i++) await verify(wrong);
    expect(await (await verify(wrong)).json()).toMatchObject({ error: 'code_locked' });
    expect((await verify(code)).status).toBe(400);
  });

  it('rejects an expired code', async () => {
    await requestCode();
    t.advance(10 * MIN + 1);
    expect(await (await verify(t.lastCode())).json()).toMatchObject({ error: 'code_expired' });
  });

  it('rejects non-numeric codes before touching the database', async () => {
    expect((await verify('12ab56')).status).toBe(400);
  });
});

describe('sessions', () => {
  it('requires a valid session for /me', async () => {
    expect((await t.call('/me')).status).toBe(401);
    expect((await t.call('/me', { cookie: 'auralis_session=forged' })).status).toBe(401);
  });

  it('returns the user on the free plan by default', async () => {
    const cookie = await login();
    const body = await (await t.call('/me', { cookie })).json();
    expect(body).toMatchObject({ ok: true, plan: 'free', user: { email: 'Ama@Example.com', name: 'Ama' } });
  });

  it('shows premium only until the paid period ends', async () => {
    const cookie = await login();
    const [user] = await db.select().from(schema.users);
    await db.insert(schema.subscriptions).values({
      userId: user!.id, plan: 'premium', billing: 'monthly', status: 'cancelled',
      expiresAt: new Date(t.deps.now().getTime() + 5 * 864e5)
    });
    expect((await (await t.call('/me', { cookie })).json()).plan).toBe('premium');
    t.advance(6 * 864e5);
    expect((await (await t.call('/me', { cookie })).json()).plan).toBe('free');
  });

  it('ends the session on logout', async () => {
    const cookie = await login();
    expect((await t.call('/auth/logout', { method: 'POST', cookie })).status).toBe(200);
    expect((await t.call('/me', { cookie })).status).toBe(401);
  });

  it('expires sessions after 30 days', async () => {
    const cookie = await login();
    t.advance(30 * 864e5 + 1);
    expect((await t.call('/me', { cookie })).status).toBe(401);
  });

  it('locks out suspended users immediately', async () => {
    const cookie = await login();
    await db.update(schema.users).set({ status: 'suspended' });
    expect((await t.call('/me', { cookie })).status).toBe(401);
  });

  it('records logins in the audit log', async () => {
    await login();
    const rows = await db.select().from(schema.auditLog);
    expect(rows.map(r => r.action)).toEqual(['login']);
  });
});

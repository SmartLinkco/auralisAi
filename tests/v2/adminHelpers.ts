import { expect } from 'vitest';
import type { Role } from '../../src/admin/auth.js';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { stepAt, totpAt } from '../../src/lib/totp.js';
import { adminCookie, type createTestApp } from './helpers.js';

type T = ReturnType<typeof createTestApp>;

export async function makeAdmin(db: Db, email: string, role: Role) {
  const [u] = await db.insert(schema.users).values({ email, name: email.split('@')[0]! }).returning();
  await db.insert(schema.subscriptions).values({ userId: u!.id, plan: 'free' });
  const [a] = await db.insert(schema.admins).values({ userId: u!.id, role }).returning();
  return { userId: u!.id, adminId: a!.id };
}

/** Full admin login with authenticator enrolment; returns the cookie and a fresh-code helper. */
export async function loginAdmin(t: T, email: string) {
  await t.call('/admin/auth/request-code', { body: { email } });
  const v = await t.call('/admin/auth/verify-code', { body: { email, code: t.lastCode() } });
  expect(v.status).toBe(200);
  const pending = adminCookie(v)!;
  const { secret } = (await (await t.call('/admin/auth/enroll', { cookie: pending })).json()) as { secret: string };
  const res = await t.call('/admin/auth/enroll', { cookie: pending, body: { code: totpAt(secret, stepAt(t.deps.now())) } });
  expect(res.status).toBe(200);
  const cookie = adminCookie(res)!;
  /** a fresh authenticator code (step-up), 31 s later so the code is a new one */
  const stepUp = async () => {
    t.advance(31_000);
    const r = await t.call('/admin/auth/step-up', { cookie, body: { code: totpAt(secret, stepAt(t.deps.now())) } });
    expect(r.status).toBe(200);
  };
  return { cookie, stepUp };
}

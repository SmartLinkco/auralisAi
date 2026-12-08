import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Role } from '../../src/admin/auth.js';
import * as schema from '../../src/db/schema.js';
import type { Db } from '../../src/deps.js';
import { stepAt, totpAt } from '../../src/lib/totp.js';
import { adminCookie, createTestApp, createTestDb, sessionCookie, TABLES } from './helpers.js';

let client: PGlite;
let db: Db;
let t: ReturnType<typeof createTestApp>;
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

async function makeAdmin(email: string, role: Role) {
  const [u] = await db.insert(schema.users).values({ email, name: email.split('@')[0]! }).returning();
  await db.insert(schema.subscriptions).values({ userId: u!.id, plan: 'free' });
  const [a] = await db.insert(schema.admins).values({ userId: u!.id, role }).returning();
  return { userId: u!.id, adminId: a!.id };
}

const now = () => t.deps.now();

/** Email step only: a pending admin session. */
async function emailStep(email: string) {
  expect((await t.call('/admin/auth/request-code', { body: { email } })).status).toBe(200);
  const res = await t.call('/admin/auth/verify-code', { body: { email, code: t.lastCode() } });
  expect(res.status).toBe(200);
  return { cookie: adminCookie(res)!, body: (await res.json()) as { next: string } };
}

/** Full login, enrolling the authenticator. Returns the cookie, TOTP secret and recovery codes. */
async function loginAdmin(email: string) {
  const { cookie } = await emailStep(email);
  const enroll = (await (await t.call('/admin/auth/enroll', { cookie })).json()) as { secret: string };
  const res = await t.call('/admin/auth/enroll', { cookie, body: { code: totpAt(enroll.secret, stepAt(now())) } });
  expect(res.status).toBe(200);
  const { recoveryCodes } = (await res.json()) as { recoveryCodes: string[] };
  return { cookie: adminCookie(res)!, secret: enroll.secret, recoveryCodes };
}

describe('admin login', () => {
  it('answers the same for non-admins and sends them nothing', async () => {
    await db.insert(schema.users).values({ email: 'member@example.com', name: 'M' });
    await makeAdmin('boss@example.com', 'owner');
    const a = await (await t.call('/admin/auth/request-code', { body: { email: 'member@example.com' } })).json();
    const b = await (await t.call('/admin/auth/request-code', { body: { email: 'boss@example.com' } })).json();
    expect(a).toEqual(b);
    expect(t.outbox).toHaveLength(1);
    expect(t.outbox[0]!.subject).toMatch(/admin code/);
  });

  it('needs the authenticator step before any admin data', async () => {
    await makeAdmin('boss@example.com', 'owner');
    const { cookie, body } = await emailStep('boss@example.com');
    expect(body.next).toBe('enroll');
    expect((await t.call('/admin/overview', { cookie })).status).toBe(401);
    const me = (await (await t.call('/admin/me', { cookie })).json()) as { stage: string };
    expect(me.stage).toBe('enroll');
  });

  it('sets a strict cookie scoped to the admin API', async () => {
    await makeAdmin('boss@example.com', 'owner');
    await t.call('/admin/auth/request-code', { body: { email: 'boss@example.com' } });
    const res = await t.call('/admin/auth/verify-code', { body: { email: 'boss@example.com', code: t.lastCode() } });
    const c = res.headers.get('set-cookie')!;
    expect(c).toMatch(/HttpOnly/);
    expect(c).toMatch(/SameSite=Strict/);
    expect(c).toMatch(/Path=\/api\/v2\/admin/);
    expect(c).toMatch(/Secure/);
  });

  it('a member login code cannot pass the admin email step', async () => {
    await makeAdmin('boss@example.com', 'owner');
    await t.call('/auth/request-code', { body: { email: 'boss@example.com' } });
    const res = await t.call('/admin/auth/verify-code', { body: { email: 'boss@example.com', code: t.lastCode() } });
    expect(res.status).toBe(400);
  });

  it('a member session cookie does not open the admin', async () => {
    await makeAdmin('boss@example.com', 'owner');
    await t.call('/auth/request-code', { body: { email: 'boss@example.com' } });
    const res = await t.call('/auth/verify-code', { body: { email: 'boss@example.com', code: t.lastCode() } });
    expect((await t.call('/admin/overview', { cookie: sessionCookie(res)! })).status).toBe(401);
  });

  it('enrols an authenticator, stores the secret encrypted and gives 10 recovery codes', async () => {
    const { adminId } = await makeAdmin('boss@example.com', 'owner');
    const { cookie, secret, recoveryCodes } = await loginAdmin('boss@example.com');
    expect(recoveryCodes).toHaveLength(10);
    const [row] = await db.select().from(schema.admins).where(eq(schema.admins.id, adminId));
    expect(row!.status).toBe('active');
    expect(row!.totpSecretEnc).not.toContain(secret);
    expect(JSON.stringify(row!.recoveryHashes)).not.toContain(recoveryCodes[0]!.replace('-', ''));
    expect((await t.call('/admin/overview', { cookie })).status).toBe(200);
  });

  it('second login: email code then authenticator code; the same code works only once', async () => {
    await makeAdmin('boss@example.com', 'owner');
    const { secret } = await loginAdmin('boss@example.com');
    t.advance(2 * MIN);
    const { cookie, body } = await emailStep('boss@example.com');
    expect(body.next).toBe('totp');
    const code = totpAt(secret, stepAt(now()));
    const ok = await t.call('/admin/auth/totp', { cookie, body: { code } });
    expect(ok.status).toBe(200);
    // replay in another session
    t.advance(MIN);
    const second = await emailStep('boss@example.com');
    expect((await t.call('/admin/auth/totp', { cookie: second.cookie, body: { code } })).status).toBe(400);
  });

  it('issues a new token when the authenticator step passes', async () => {
    await makeAdmin('boss@example.com', 'owner');
    const { secret } = await loginAdmin('boss@example.com');
    t.advance(2 * MIN);
    const { cookie: pending } = await emailStep('boss@example.com');
    const res = await t.call('/admin/auth/totp', { cookie: pending, body: { code: totpAt(secret, stepAt(now())) } });
    const full = adminCookie(res)!;
    expect(full).not.toBe(pending);
    expect((await t.call('/admin/overview', { cookie: pending })).status).toBe(401);
    expect((await t.call('/admin/overview', { cookie: full })).status).toBe(200);
  });

  it('accepts each recovery code once', async () => {
    await makeAdmin('boss@example.com', 'owner');
    const { recoveryCodes } = await loginAdmin('boss@example.com');
    t.advance(2 * MIN);
    const a = await emailStep('boss@example.com');
    expect((await t.call('/admin/auth/totp', { cookie: a.cookie, body: { recoveryCode: recoveryCodes[0] } })).status).toBe(200);
    t.advance(2 * MIN);
    const b = await emailStep('boss@example.com');
    expect((await t.call('/admin/auth/totp', { cookie: b.cookie, body: { recoveryCode: recoveryCodes[0] } })).status).toBe(400);
  });

  it('locks for 15 minutes after 5 wrong authenticator codes and alerts', async () => {
    await makeAdmin('boss@example.com', 'owner');
    const { secret } = await loginAdmin('boss@example.com');
    t.advance(2 * MIN);
    const { cookie } = await emailStep('boss@example.com');
    const right = totpAt(secret, stepAt(now()));
    const wrong = right === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect((await t.call('/admin/auth/totp', { cookie, body: { code: wrong } })).status).toBe(400);
    expect((await t.call('/admin/auth/totp', { cookie, body: { code: wrong } })).status).toBe(423);
    expect((await t.call('/admin/auth/totp', { cookie, body: { code: right } })).status).toBe(423);
    expect(t.alerts.map(a => a.kind)).toContain('admin_locked');
  });

  it('ends a session after 30 minutes idle', async () => {
    await makeAdmin('boss@example.com', 'owner');
    const { cookie } = await loginAdmin('boss@example.com');
    t.advance(29 * MIN);
    expect((await t.call('/admin/overview', { cookie })).status).toBe(200);
    t.advance(29 * MIN);
    expect((await t.call('/admin/overview', { cookie })).status).toBe(200);
    t.advance(31 * MIN);
    expect((await t.call('/admin/overview', { cookie })).status).toBe(401);
  });

  it('ends a session after 12 hours even when active', async () => {
    await makeAdmin('boss@example.com', 'owner');
    const { cookie } = await loginAdmin('boss@example.com');
    for (let i = 0; i < 25; i++) {
      t.advance(29 * MIN);
      await t.call('/admin/me', { cookie });
    }
    expect((await t.call('/admin/overview', { cookie })).status).toBe(401);
  });

  it('refuses writes from another site', async () => {
    await makeAdmin('boss@example.com', 'owner');
    const res = await t.call('/admin/auth/request-code', { body: { email: 'boss@example.com' }, origin: 'https://evil.test' });
    expect(res.status).toBe(403);
  });

  it('logout revokes the session', async () => {
    await makeAdmin('boss@example.com', 'owner');
    const { cookie } = await loginAdmin('boss@example.com');
    expect((await t.call('/admin/auth/logout', { cookie, method: 'POST' })).status).toBe(200);
    expect((await t.call('/admin/overview', { cookie })).status).toBe(401);
  });

  it('a disabled admin cannot log in', async () => {
    const { adminId } = await makeAdmin('boss@example.com', 'support');
    await db.update(schema.admins).set({ status: 'disabled' }).where(eq(schema.admins.id, adminId));
    await t.call('/admin/auth/request-code', { body: { email: 'boss@example.com' } });
    expect(t.outbox).toHaveLength(0);
  });
});

describe('roles', () => {
  const ROUTES: Array<{ path: string; method?: string; body?: unknown; allowed: Role[] }> = [
    { path: '/admin/overview', allowed: ['owner', 'support', 'analyst', 'finance', 'viewer'] },
    { path: '/admin/members?q=ama', allowed: ['owner', 'support', 'finance', 'viewer'] },
    { path: '/admin/admins', allowed: ['owner'] }
  ];

  for (const role of ['owner', 'support', 'analyst', 'finance', 'viewer'] as Role[]) {
    it(`${role}: only the routes the role allows`, async () => {
      await makeAdmin(`${role}@example.com`, role);
      const { cookie } = await loginAdmin(`${role}@example.com`);
      for (const r of ROUTES) {
        const res = await t.call(r.path, { cookie, method: r.method, body: r.body });
        expect([r.path, res.status]).toEqual([r.path, r.allowed.includes(role) ? 200 : 403]);
      }
    });
  }

  it('only finance, viewer and owner see money on the overview', async () => {
    await makeAdmin('s@example.com', 'support');
    await makeAdmin('f@example.com', 'finance');
    const s = await loginAdmin('s@example.com');
    const f = await loginAdmin('f@example.com');
    expect(((await (await t.call('/admin/overview', { cookie: s.cookie })).json()) as { money: unknown }).money).toBeNull();
    expect(((await (await t.call('/admin/overview', { cookie: f.cookie })).json()) as { money: unknown }).money).not.toBeNull();
  });
});

describe('team management', () => {
  it('owner invites an admin after a fresh authenticator code, and it is audited', async () => {
    await makeAdmin('boss@example.com', 'owner');
    await db.insert(schema.users).values({ email: 'kofi@example.com', name: 'Kofi' });
    const { cookie, secret } = await loginAdmin('boss@example.com');
    t.advance(6 * MIN);
    expect((await t.call('/admin/admins', { cookie, body: { email: 'kofi@example.com', role: 'support' } })).status).toBe(403);
    t.advance(MIN);
    expect((await t.call('/admin/auth/step-up', { cookie, body: { code: totpAt(secret, stepAt(now())) } })).status).toBe(200);
    const res = await t.call('/admin/admins', { cookie, body: { email: 'kofi@example.com', role: 'support' } });
    expect(res.status).toBe(200);
    expect(t.outbox.at(-1)!.subject).toMatch(/Support/);
    const log = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'admin.admin_invited'));
    expect(log).toHaveLength(1);
    expect(log[0]!.actorAdminId).not.toBeNull();
  });

  it('cannot invite an email without an account', async () => {
    await makeAdmin('boss@example.com', 'owner');
    const { cookie } = await loginAdmin('boss@example.com');
    const res = await t.call('/admin/admins', { cookie, body: { email: 'ghost@example.com', role: 'viewer' } });
    expect(res.status).toBe(404);
  });

  it('the last owner cannot be demoted, and owners cannot change themselves', async () => {
    const boss = await makeAdmin('boss@example.com', 'owner');
    const two = await makeAdmin('two@example.com', 'owner');
    const { cookie } = await loginAdmin('boss@example.com');
    expect((await t.call(`/admin/admins/${boss.adminId}`, { cookie, method: 'PATCH', body: { role: 'viewer' } })).status).toBe(400);
    // two never enrolled: not an active owner, so demoting would leave boss as the only one, which is fine
    expect((await t.call(`/admin/admins/${two.adminId}`, { cookie, method: 'PATCH', body: { role: 'viewer' } })).status).toBe(200);
  });

  it('disabling an admin ends their sessions at once', async () => {
    await makeAdmin('boss@example.com', 'owner');
    const sup = await makeAdmin('sup@example.com', 'support');
    const boss = await loginAdmin('boss@example.com');
    const s = await loginAdmin('sup@example.com');
    expect((await t.call('/admin/overview', { cookie: s.cookie })).status).toBe(200);
    expect((await t.call(`/admin/admins/${sup.adminId}`, { cookie: boss.cookie, method: 'PATCH', body: { status: 'disabled' } })).status).toBe(200);
    expect((await t.call('/admin/overview', { cookie: s.cookie })).status).toBe(401);
  });

  it('member search finds by email, name and phone, without wildcards leaking', async () => {
    await makeAdmin('boss@example.com', 'owner');
    await db.insert(schema.users).values([
      { email: 'ama@example.com', name: 'Ama Mensah', phone: '+233241234567' },
      { email: 'kojo@example.com', name: 'Kojo' }
    ]);
    const { cookie } = await loginAdmin('boss@example.com');
    const find = async (q: string) =>
      ((await (await t.call(`/admin/members?q=${encodeURIComponent(q)}`, { cookie })).json()) as { members: Array<{ email: string }> }).members.map(m => m.email);
    expect(await find('mensah')).toEqual(['ama@example.com']);
    expect(await find('0241234567')).toEqual(['ama@example.com']);
    expect(await find('kojo@')).toEqual(['kojo@example.com']);
    expect(await find('%%')).toEqual([]);
  });

  it("lists every member without a search, newest first, filtered by plan, 50 a page", async () => {
    await makeAdmin("boss@example.com", "owner");
    const base = new Date("2026-01-01T00:00:00Z").getTime();
    const made = await db
      .insert(schema.users)
      .values(Array.from({ length: 55 }, (_, i) => ({ email: `m${i}@example.com`, name: `M${i}`, createdAt: new Date(base + i * 1000) })))
      .returning();
    await db.insert(schema.subscriptions).values({ userId: made[3]!.id, plan: "premium", billing: "monthly", expiresAt: new Date(t.deps.now().getTime() + 864e5) });
    await db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, made[4]!.id));
    const { cookie } = await loginAdmin("boss@example.com");
    const list = async (qs: string) =>
      (await (await t.call(`/admin/members${qs}`, { cookie })).json()) as { total: number; members: Array<{ email: string }> };
    const all = await list("");
    expect(all.total).toBe(56); // 55 members and the admin
    expect(all.members).toHaveLength(50);
    expect(all.members[0]!.email).toBe("boss@example.com");
    expect(all.members[1]!.email).toBe("m54@example.com");
    expect((await list("?offset=50")).members).toHaveLength(6);
    expect((await list("?plan=premium")).members.map(m => m.email)).toEqual(["m3@example.com"]);
    expect((await list("?plan=suspended")).members.map(m => m.email)).toEqual(["m4@example.com"]);
    expect((await list("?plan=free")).total).toBe(54);
    expect((await list("?q=m5&plan=all")).members.map(m => m.email)).toEqual(["m54@example.com", "m53@example.com", "m52@example.com", "m51@example.com", "m50@example.com", "m5@example.com"]);
  });
});

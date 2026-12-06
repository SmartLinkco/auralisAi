/**
 * P5-01..03 admin access: accounts with roles, two-step login, sessions, role guard, audit.
 *
 * Login: POST /admin/auth/request-code {email} -> emailed code (admin namespace)
 *        POST /admin/auth/verify-code  {email, code} -> pending session cookie
 *        first time:  GET /admin/auth/enroll -> QR link; POST /admin/auth/enroll {code} -> recovery codes
 *        afterwards:  POST /admin/auth/totp {code} or {recoveryCode}
 * The session is full only after the authenticator step. It lasts 12 hours at most and ends after
 * 30 minutes idle. Sensitive actions also need POST /admin/auth/step-up {code} within 5 minutes.
 *
 * Cookie: auralis_admin, HttpOnly, SameSite=Strict, Path=/api/v2/admin, so it never travels with
 * member pages or other sites' requests. Writes also check the Origin header.
 */
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { CODE_MINUTES, emailCodes } from '../auth/codes.js';
import { clientIp, readJson } from '../auth/routes.js';
import { adminSessions, admins, auditLog, users } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { adminCodeEmail, adminInviteEmail } from '../emails/templates.js';
import { randomToken, sha256Hex } from '../lib/crypto.js';
import { decryptSecret, encryptSecret, matchTotp, newRecoveryCodes, newTotpSecret, otpauthUri } from '../lib/totp.js';

export const ADMIN_COOKIE = 'auralis_admin';
const COOKIE_PATH = '/api/v2/admin';
const PENDING_MINUTES = 10;
const SESSION_HOURS = 12;
const IDLE_MINUTES = 30;
const STEP_UP_MINUTES = 5;
const MAX_TOTP_FAILURES = 5;
const LOCK_MINUTES = 15;

export type Role = 'owner' | 'support' | 'analyst' | 'finance' | 'viewer';
export const ROLES: Role[] = ['owner', 'support', 'analyst', 'finance', 'viewer'];

export interface AdminCtx {
  sessionId: string;
  adminId: string;
  userId: string;
  email: string;
  name: string;
  role: Role;
  status: 'invited' | 'active' | 'disabled';
  totpEnabled: boolean;
  mfa: boolean;
  stepUpAt: Date | null;
}
export type AdminEnv = { Variables: { admin: AdminCtx } };

const emailSchema = z.string().trim().toLowerCase().pipe(z.email()).pipe(z.string().max(254));
const totpSchema = z.union([
  z.object({ code: z.string().trim().regex(/^\d{6}$/) }),
  z.object({ recoveryCode: z.string().trim().toLowerCase().regex(/^[a-z2-7]{4}-?[a-z2-7]{4}$/) })
]);
const recoveryHash = (code: string) => sha256Hex(code.replace('-', ''));

export function adminAuth(deps: Deps) {
  const { db, limiter } = deps;
  const codes = emailCodes(deps);
  const app = new Hono<AdminEnv>();

  const tooMany = (c: Context, retryAfter: number) => {
    c.header('Retry-After', String(retryAfter));
    return c.json({ ok: false, error: 'rate_limited', retryAfter }, 429);
  };

  /** Records an admin action. Details carry the target and before/after values. */
  const audit = (c: Context<AdminEnv>, action: string, details: Record<string, unknown> = {}) =>
    db.insert(auditLog).values({ actorAdminId: c.get('admin').adminId, action: `admin.${action}`, details });

  // Writes must come from our own pages (on top of SameSite=Strict).
  app.use('/admin/*', async (c, next) => {
    if (c.req.method !== 'GET' && deps.appUrl) {
      const origin = c.req.header('origin');
      if (origin && origin !== new URL(deps.appUrl).origin) return c.json({ ok: false, error: 'bad_origin' }, 403);
    }
    c.header('Cache-Control', 'no-store');
    await next();
  });

  async function loadSession(c: Context): Promise<AdminCtx | null> {
    const token = getCookie(c, ADMIN_COOKIE);
    if (!token) return null;
    const now = deps.now();
    const [row] = await db
      .select({
        sessionId: adminSessions.id,
        lastSeenAt: adminSessions.lastSeenAt,
        mfaAt: adminSessions.mfaAt,
        stepUpAt: adminSessions.stepUpAt,
        adminId: admins.id,
        role: admins.role,
        status: admins.status,
        totpEnabledAt: admins.totpEnabledAt,
        userId: users.id,
        email: users.email,
        name: users.name
      })
      .from(adminSessions)
      .innerJoin(admins, eq(admins.id, adminSessions.adminId))
      .innerJoin(users, eq(users.id, admins.userId))
      .where(
        and(
          eq(adminSessions.tokenHash, sha256Hex(token)),
          isNull(adminSessions.revokedAt),
          gt(adminSessions.expiresAt, now),
          sql`${admins.status} <> 'disabled'`,
          eq(users.status, 'active')
        )
      )
      .limit(1);
    if (!row) return null;
    if (row.mfaAt && now.getTime() - row.lastSeenAt.getTime() > IDLE_MINUTES * 60_000) {
      await db.update(adminSessions).set({ revokedAt: now }).where(eq(adminSessions.id, row.sessionId));
      return null;
    }
    if (now.getTime() - row.lastSeenAt.getTime() > 60_000) {
      await db.update(adminSessions).set({ lastSeenAt: now }).where(eq(adminSessions.id, row.sessionId));
    }
    return {
      sessionId: row.sessionId,
      adminId: row.adminId,
      userId: row.userId,
      email: row.email,
      name: row.name,
      role: row.role,
      status: row.status,
      totpEnabled: Boolean(row.totpEnabledAt),
      mfa: Boolean(row.mfaAt),
      stepUpAt: row.stepUpAt
    };
  }

  const unauthorized = (c: Context) => {
    deleteCookie(c, ADMIN_COOKIE, { path: COOKIE_PATH });
    return c.json({ ok: false, error: 'admin_auth_required' }, 401);
  };

  /** Email step passed; the authenticator step may still be due. */
  const pendingSession = createMiddleware<AdminEnv>(async (c, next) => {
    const a = await loadSession(c);
    if (!a) return unauthorized(c);
    c.set('admin', a);
    await next();
  });

  /** Fully logged in (email code and authenticator code). */
  const requireAdmin = createMiddleware<AdminEnv>(async (c, next) => {
    const a = await loadSession(c);
    if (!a || !a.mfa) return unauthorized(c);
    c.set('admin', a);
    await next();
  });

  /** Owner can always; otherwise the admin's role must be listed. Use after requireAdmin. */
  const allow = (...roles: Role[]) =>
    createMiddleware<AdminEnv>(async (c, next) => {
      const { role } = c.get('admin');
      if (role !== 'owner' && !roles.includes(role)) return c.json({ ok: false, error: 'forbidden' }, 403);
      await next();
    });

  /** A fresh authenticator code in the last 5 minutes, for money, broadcasts, strategy and roles. */
  const requireStepUp = createMiddleware<AdminEnv>(async (c, next) => {
    const at = c.get('admin').stepUpAt;
    if (!at || deps.now().getTime() - at.getTime() > STEP_UP_MINUTES * 60_000) {
      return c.json({ ok: false, error: 'step_up_required' }, 403);
    }
    await next();
  });

  /* ---------- login ---------- */

  app.post('/admin/auth/request-code', async c => {
    const input = await readJson(c, z.object({ email: emailSchema }));
    if (!input) return c.json({ ok: false, error: 'invalid_email' }, 400);
    for (const [key, limit, window] of [
      [`admin-otp:ip:${clientIp(c)}`, 10, 3600],
      [`admin-otp:email:${input.email}`, 5, 3600]
    ] as const) {
      const r = await limiter.hit(key, limit, window);
      if (!r.allowed) return tooMany(c, r.retryAfter);
    }
    const sent = c.json({ ok: true, message: 'If this email belongs to an admin, a code has been sent.' });
    const [a] = await db
      .select({ userId: users.id, email: users.email })
      .from(admins)
      .innerJoin(users, eq(users.id, admins.userId))
      .where(and(sql`lower(${users.email}) = ${input.email}`, eq(users.status, 'active'), sql`${admins.status} <> 'disabled'`))
      .limit(1);
    if (!a) return sent;
    const outcome = await codes.issue(a.userId, 'admin', code => adminCodeEmail(a.email, code, CODE_MINUTES));
    return outcome === 'email_failed' ? c.json({ ok: false, error: 'email_failed' }, 502) : sent;
  });

  app.post('/admin/auth/verify-code', async c => {
    const r = await limiter.hit(`admin-verify:ip:${clientIp(c)}`, 20, 600);
    if (!r.allowed) return tooMany(c, r.retryAfter);
    const input = await readJson(c, z.object({ email: emailSchema, code: z.string().trim().regex(/^\d{6}$/) }));
    if (!input) return c.json({ ok: false, error: 'invalid_input' }, 400);
    const [a] = await db
      .select({ adminId: admins.id, userId: users.id, totpEnabledAt: admins.totpEnabledAt })
      .from(admins)
      .innerJoin(users, eq(users.id, admins.userId))
      .where(and(sql`lower(${users.email}) = ${input.email}`, eq(users.status, 'active'), sql`${admins.status} <> 'disabled'`))
      .limit(1);
    if (!a) return c.json({ ok: false, error: 'invalid_code' }, 400);
    const checked = await codes.check(a.userId, 'admin', input.code);
    if (!checked.ok) return c.json(checked, 400);

    const now = deps.now();
    const token = randomToken();
    const expiresAt = new Date(now.getTime() + PENDING_MINUTES * 60_000);
    await db.insert(adminSessions).values({
      adminId: a.adminId,
      tokenHash: sha256Hex(token),
      createdAt: now,
      lastSeenAt: now,
      expiresAt,
      userAgent: c.req.header('user-agent')?.slice(0, 300),
      ip: clientIp(c)
    });
    setCookie(c, ADMIN_COOKIE, token, { httpOnly: true, secure: deps.secureCookies, sameSite: 'Strict', path: COOKIE_PATH, expires: expiresAt });
    return c.json({ ok: true, next: a.totpEnabledAt ? 'totp' : 'enroll' });
  });

  /** Upgrades a pending session to a full one: 12 hours, authenticator passed. */
  async function completeLogin(c: Context<AdminEnv>, step: number | null) {
    const now = deps.now();
    const a = c.get('admin');
    const expiresAt = new Date(now.getTime() + SESSION_HOURS * 3600_000);
    const token = randomToken();
    // A new token at the privilege change, so a token seen before the second step is worthless after it.
    await db
      .update(adminSessions)
      .set({ tokenHash: sha256Hex(token), mfaAt: now, stepUpAt: now, lastSeenAt: now, expiresAt })
      .where(eq(adminSessions.id, a.sessionId));
    await db
      .update(admins)
      .set({ failedTotp: 0, lockedUntil: null, lastLoginAt: now, updatedAt: now, ...(step !== null ? { totpLastStep: step } : {}) })
      .where(eq(admins.id, a.adminId));
    setCookie(c, ADMIN_COOKIE, token, { httpOnly: true, secure: deps.secureCookies, sameSite: 'Strict', path: COOKIE_PATH, expires: expiresAt });
    await db.insert(auditLog).values({ actorAdminId: a.adminId, action: 'admin.login', details: { sessionId: a.sessionId, ip: clientIp(c) } });
  }

  app.get('/admin/auth/enroll', pendingSession, async c => {
    const a = c.get('admin');
    if (a.totpEnabled) return c.json({ ok: false, error: 'already_enrolled' }, 409);
    const secret = newTotpSecret();
    await db.update(admins).set({ totpSecretEnc: encryptSecret(deps.secret, secret), updatedAt: deps.now() }).where(eq(admins.id, a.adminId));
    return c.json({ ok: true, secret, otpauth: otpauthUri(secret, a.email), account: a.email });
  });

  app.post('/admin/auth/enroll', pendingSession, async c => {
    const a = c.get('admin');
    if (a.totpEnabled) return c.json({ ok: false, error: 'already_enrolled' }, 409);
    const input = await readJson(c, z.object({ code: z.string().trim().regex(/^\d{6}$/) }));
    if (!input) return c.json({ ok: false, error: 'invalid_code' }, 400);
    const [row] = await db.select({ enc: admins.totpSecretEnc }).from(admins).where(eq(admins.id, a.adminId)).limit(1);
    if (!row?.enc) return c.json({ ok: false, error: 'enroll_first' }, 400);
    const step = matchTotp(decryptSecret(deps.secret, row.enc), input.code, deps.now(), null);
    if (step === null) return c.json({ ok: false, error: 'invalid_code' }, 400);
    const recovery = newRecoveryCodes();
    await db
      .update(admins)
      .set({ totpEnabledAt: deps.now(), status: 'active', recoveryHashes: recovery.map(recoveryHash) })
      .where(eq(admins.id, a.adminId));
    await completeLogin(c, step);
    await db.insert(auditLog).values({ actorAdminId: a.adminId, action: 'admin.authenticator_enrolled', details: {} });
    return c.json({ ok: true, recoveryCodes: recovery });
  });

  /** Checks an authenticator or recovery code, with lockout. Returns the step for TOTP codes. */
  async function checkSecondFactor(adminId: string, body: unknown): Promise<{ ok: true; step: number | null } | { ok: false; status: 400 | 423; error: string }> {
    const parsed = totpSchema.safeParse(body);
    if (!parsed.success) return { ok: false, status: 400, error: 'invalid_code' };
    const now = deps.now();
    const [row] = await db.select().from(admins).where(eq(admins.id, adminId)).limit(1);
    if (!row?.totpSecretEnc || !row.totpEnabledAt) return { ok: false, status: 400, error: 'enroll_first' };
    if (row.lockedUntil && row.lockedUntil > now) return { ok: false, status: 423, error: 'locked' };

    let step: number | null = null;
    let good = false;
    if ('code' in parsed.data) {
      step = matchTotp(decryptSecret(deps.secret, row.totpSecretEnc), parsed.data.code, now, row.totpLastStep);
      good = step !== null;
    } else {
      const h = recoveryHash(parsed.data.recoveryCode);
      if (row.recoveryHashes.includes(h)) {
        // used up, atomically: a code that two requests race on works once
        const [spent] = await db
          .update(admins)
          .set({ recoveryHashes: row.recoveryHashes.filter(x => x !== h) })
          .where(and(eq(admins.id, adminId), sql`${admins.recoveryHashes} @> ${JSON.stringify([h])}::jsonb`))
          .returning({ id: admins.id });
        good = Boolean(spent);
        if (good) await db.insert(auditLog).values({ actorAdminId: adminId, action: 'admin.recovery_code_used', details: { left: row.recoveryHashes.length - 1 } });
      }
    }
    if (good) return { ok: true, step };

    const failures = row.failedTotp + 1;
    const lock = failures >= MAX_TOTP_FAILURES;
    await db
      .update(admins)
      .set({ failedTotp: lock ? 0 : failures, lockedUntil: lock ? new Date(now.getTime() + LOCK_MINUTES * 60_000) : row.lockedUntil })
      .where(eq(admins.id, adminId));
    if (lock) {
      await deps.alert('admin_locked', 'An admin account was locked after repeated wrong authenticator codes', { adminId });
      await db.insert(auditLog).values({ actorAdminId: adminId, action: 'admin.locked', details: { minutes: LOCK_MINUTES } });
      return { ok: false, status: 423, error: 'locked' };
    }
    return { ok: false, status: 400, error: 'invalid_code' };
  }

  app.post('/admin/auth/totp', pendingSession, async c => {
    const r = await limiter.hit(`admin-totp:ip:${clientIp(c)}`, 20, 600);
    if (!r.allowed) return tooMany(c, r.retryAfter);
    const result = await checkSecondFactor(c.get('admin').adminId, await c.req.json().catch(() => null));
    if (!result.ok) return c.json({ ok: false, error: result.error }, result.status);
    await completeLogin(c, result.step);
    return c.json({ ok: true });
  });

  app.post('/admin/auth/step-up', requireAdmin, async c => {
    const a = c.get('admin');
    const result = await checkSecondFactor(a.adminId, await c.req.json().catch(() => null));
    if (!result.ok) return c.json({ ok: false, error: result.error }, result.status);
    const now = deps.now();
    await db.update(adminSessions).set({ stepUpAt: now }).where(eq(adminSessions.id, a.sessionId));
    if (result.step !== null) await db.update(admins).set({ totpLastStep: result.step }).where(eq(admins.id, a.adminId));
    return c.json({ ok: true, until: new Date(now.getTime() + STEP_UP_MINUTES * 60_000) });
  });

  app.post('/admin/auth/logout', pendingSession, async c => {
    await db.update(adminSessions).set({ revokedAt: deps.now() }).where(eq(adminSessions.id, c.get('admin').sessionId));
    deleteCookie(c, ADMIN_COOKIE, { path: COOKIE_PATH });
    return c.json({ ok: true });
  });

  /** Who is logged in; `stage` tells the login page which step to show. */
  app.get('/admin/me', pendingSession, async c => {
    const a = c.get('admin');
    const fresh = a.stepUpAt ? deps.now().getTime() - a.stepUpAt.getTime() < STEP_UP_MINUTES * 60_000 : false;
    return c.json({
      ok: true,
      stage: a.mfa ? 'in' : a.totpEnabled ? 'totp' : 'enroll',
      admin: { id: a.adminId, email: a.email, name: a.name, role: a.role },
      stepUpFresh: fresh
    });
  });

  /* ---------- team (Owner) ---------- */

  const owner = allow();

  app.get('/admin/admins', requireAdmin, owner, async c => {
    const rows = await db
      .select({
        id: admins.id,
        email: users.email,
        name: users.name,
        role: admins.role,
        status: admins.status,
        authenticator: sql<boolean>`${admins.totpEnabledAt} is not null`,
        lastLoginAt: admins.lastLoginAt,
        createdAt: admins.createdAt
      })
      .from(admins)
      .innerJoin(users, eq(users.id, admins.userId))
      .orderBy(admins.createdAt);
    return c.json({ ok: true, admins: rows });
  });

  app.post('/admin/admins', requireAdmin, owner, requireStepUp, async c => {
    const input = await readJson(c, z.object({ email: emailSchema, role: z.enum(ROLES) }));
    if (!input) return c.json({ ok: false, error: 'invalid_input' }, 400);
    const [u] = await db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(and(sql`lower(${users.email}) = ${input.email}`, eq(users.status, 'active')))
      .limit(1);
    if (!u) return c.json({ ok: false, error: 'no_account', message: 'Ask them to create a free Auralis account with this email first.' }, 404);
    const [created] = await db
      .insert(admins)
      .values({ userId: u.id, role: input.role, invitedBy: c.get('admin').adminId })
      .onConflictDoNothing()
      .returning({ id: admins.id });
    if (!created) return c.json({ ok: false, error: 'already_admin' }, 409);
    await audit(c, 'admin_invited', { adminId: created.id, email: u.email, role: input.role });
    await deps.mailer.send(adminInviteEmail(u.email, u.name, input.role, `${deps.appUrl ?? ''}/admin/login`)).catch(() => undefined);
    return c.json({ ok: true, id: created.id });
  });

  /** The last active owner cannot be demoted or disabled: there must always be someone in charge. */
  async function otherActiveOwners(exceptId: string) {
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(admins)
      .where(and(eq(admins.role, 'owner'), eq(admins.status, 'active'), sql`${admins.id} <> ${exceptId}`));
    return r?.n ?? 0;
  }

  app.patch('/admin/admins/:id', requireAdmin, owner, requireStepUp, async c => {
    const id = c.req.param('id');
    const input = await readJson(c, z.object({ role: z.enum(ROLES).optional(), status: z.enum(['active', 'disabled']).optional() }).strict());
    if (!input || (!input.role && !input.status)) return c.json({ ok: false, error: 'invalid_input' }, 400);
    if (id === c.get('admin').adminId) return c.json({ ok: false, error: 'not_yourself' }, 400);
    const [before] = await db.select({ role: admins.role, status: admins.status, totp: admins.totpEnabledAt }).from(admins).where(eq(admins.id, id)).limit(1);
    if (!before) return c.json({ ok: false, error: 'not_found' }, 404);
    const losingOwner = before.role === 'owner' && ((input.role && input.role !== 'owner') || input.status === 'disabled');
    if (losingOwner && (await otherActiveOwners(id)) === 0) return c.json({ ok: false, error: 'last_owner' }, 400);
    // re-enabling someone who never set up their authenticator puts them back to invited
    const status = input.status === 'active' && !before.totp ? 'invited' : input.status;
    await db.update(admins).set({ ...(input.role ? { role: input.role } : {}), ...(status ? { status } : {}), updatedAt: deps.now() }).where(eq(admins.id, id));
    if (input.status === 'disabled' || (input.role && input.role !== before.role)) {
      await db.update(adminSessions).set({ revokedAt: deps.now() }).where(and(eq(adminSessions.adminId, id), isNull(adminSessions.revokedAt)));
    }
    await audit(c, 'admin_changed', { adminId: id, before: { role: before.role, status: before.status }, after: input });
    return c.json({ ok: true });
  });

  app.post('/admin/admins/:id/reset-authenticator', requireAdmin, owner, requireStepUp, async c => {
    const id = c.req.param('id');
    const [row] = await db
      .update(admins)
      .set({ totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, recoveryHashes: [], failedTotp: 0, lockedUntil: null, status: 'invited', updatedAt: deps.now() })
      .where(eq(admins.id, id))
      .returning({ id: admins.id });
    if (!row) return c.json({ ok: false, error: 'not_found' }, 404);
    await db.update(adminSessions).set({ revokedAt: deps.now() }).where(and(eq(adminSessions.adminId, id), isNull(adminSessions.revokedAt)));
    await audit(c, 'authenticator_reset', { adminId: id });
    return c.json({ ok: true });
  });

  return { routes: app, requireAdmin, allow, requireStepUp, audit };
}

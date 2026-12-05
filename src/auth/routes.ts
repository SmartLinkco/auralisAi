/**
 * P1-03 passwordless login: emailed 6-digit code -> HttpOnly session cookie.
 *
 *  POST /auth/request-code { email }        always answers the same way, so it can't be used to
 *                                            discover which emails have accounts
 *  POST /auth/verify-code  { email, code }  sets the session cookie
 *  POST /auth/logout                         revokes the session
 *  GET  /me                                  current user and effective plan
 *
 * Same rules as the Phase 0 Apps Script login: newest code only, 10-minute expiry, 60 s resend
 * cooldown, 5 codes per email per hour, locked after 5 wrong attempts. Codes are stored as HMACs
 * and session tokens as SHA-256 hashes; neither is ever stored in the clear.
 */
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { auditLog, otpCodes, sessions, subscriptions, users } from '../db/schema';
import type { Deps } from '../deps';
import { hmacHex, randomCode, randomToken, safeEqualHex, sha256Hex } from '../lib/crypto';

export const SESSION_COOKIE = 'auralis_session';
const SESSION_DAYS = 30;
const CODE_MINUTES = 10;
const RESEND_COOLDOWN_S = 60;
const MAX_ATTEMPTS = 5;

type SessionUser = { id: string; email: string; name: string; sessionId: string };
export type AuthEnv = { Variables: { user: SessionUser } };

const emailSchema = z.string().trim().toLowerCase().pipe(z.email()).pipe(z.string().max(254));
const requestSchema = z.object({ email: emailSchema });
const verifySchema = z.object({ email: emailSchema, code: z.string().trim().regex(/^\d{6}$/) });

const clientIp = (c: Context) =>
  c.req.header('x-real-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';

async function readJson<T>(c: Context, schema: z.ZodType<T>): Promise<T | null> {
  const body = await c.req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

export function authRoutes(deps: Deps) {
  const { db, mailer, limiter, secret } = deps;
  const app = new Hono<AuthEnv>();
  const codeHash = (userId: string, code: string) => hmacHex(secret, `${userId}:${code}`);

  const tooMany = (c: Context, retryAfter: number) => {
    c.header('Retry-After', String(retryAfter));
    return c.json({ ok: false, error: 'rate_limited', retryAfter }, 429);
  };

  app.post('/auth/request-code', async c => {
    const input = await readJson(c, requestSchema);
    if (!input) return c.json({ ok: false, error: 'invalid_email' }, 400);
    const { email } = input;

    for (const [key, limit, window] of [
      [`otp:ip:${clientIp(c)}`, 20, 3600],
      [`otp:email:${email}`, 5, 3600]
    ] as const) {
      const r = await limiter.hit(key, limit, window);
      if (!r.allowed) return tooMany(c, r.retryAfter);
    }

    // From here on every path returns the same answer.
    const sent = c.json({ ok: true, message: 'If an account exists for this email, a code has been sent.' });
    const now = deps.now();

    const [user] = await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(sql`lower(${users.email}) = ${email}`, eq(users.status, 'active')))
      .limit(1);
    if (!user) return sent;

    const [latest] = await db
      .select({ createdAt: otpCodes.createdAt })
      .from(otpCodes)
      .where(eq(otpCodes.userId, user.id))
      .orderBy(desc(otpCodes.createdAt))
      .limit(1);
    if (latest && now.getTime() - latest.createdAt.getTime() < RESEND_COOLDOWN_S * 1000) return sent;

    const code = randomCode();
    await db
      .update(otpCodes)
      .set({ status: 'superseded' })
      .where(and(eq(otpCodes.userId, user.id), eq(otpCodes.status, 'pending')));
    const [row] = await db
      .insert(otpCodes)
      .values({
        userId: user.id,
        codeHash: codeHash(user.id, code),
        createdAt: now,
        expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000)
      })
      .onConflictDoNothing() // a parallel request already issued one
      .returning({ id: otpCodes.id });
    if (!row) return sent;

    try {
      await mailer.send({
        to: user.email,
        subject: `${code} is your Auralis AI login code`,
        text:
          `Your Auralis AI login code is ${code}\n\n` +
          `It expires in ${CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.`
      });
    } catch (err) {
      console.error('Login code email failed', err);
      await db.update(otpCodes).set({ status: 'superseded' }).where(eq(otpCodes.id, row.id));
      return c.json({ ok: false, error: 'email_failed' }, 502);
    }
    return sent;
  });

  app.post('/auth/verify-code', async c => {
    const r = await limiter.hit(`verify:ip:${clientIp(c)}`, 30, 600);
    if (!r.allowed) return tooMany(c, r.retryAfter);

    const input = await readJson(c, verifySchema);
    if (!input) return c.json({ ok: false, error: 'invalid_input' }, 400);
    const now = deps.now();
    const invalid = c.json({ ok: false, error: 'invalid_code' }, 400);

    const [user] = await db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(and(sql`lower(${users.email}) = ${input.email}`, eq(users.status, 'active')))
      .limit(1);
    if (!user) return invalid;

    const [otp] = await db
      .select()
      .from(otpCodes)
      .where(and(eq(otpCodes.userId, user.id), eq(otpCodes.status, 'pending')))
      .limit(1);
    if (!otp) return invalid;
    if (otp.expiresAt <= now) return c.json({ ok: false, error: 'code_expired' }, 400);

    if (!safeEqualHex(otp.codeHash, codeHash(user.id, input.code))) {
      // Atomic: concurrent wrong guesses can't exceed the attempt limit.
      const [after] = await db
        .update(otpCodes)
        .set({
          attempts: sql`${otpCodes.attempts} + 1`,
          status: sql`case when ${otpCodes.attempts} + 1 >= ${MAX_ATTEMPTS} then 'locked'::otp_status else ${otpCodes.status} end`
        })
        .where(and(eq(otpCodes.id, otp.id), eq(otpCodes.status, 'pending')))
        .returning({ attempts: otpCodes.attempts, status: otpCodes.status });
      if (!after || after.status === 'locked') {
        return c.json({ ok: false, error: 'code_locked', message: 'Too many wrong attempts. Request a new code.' }, 400);
      }
      return c.json({ ok: false, error: 'invalid_code', attemptsLeft: MAX_ATTEMPTS - after.attempts }, 400);
    }

    // Single use, even if two correct requests race.
    const [used] = await db
      .update(otpCodes)
      .set({ status: 'used' })
      .where(and(eq(otpCodes.id, otp.id), eq(otpCodes.status, 'pending')))
      .returning({ id: otpCodes.id });
    if (!used) return invalid;

    const token = randomToken();
    const expiresAt = new Date(now.getTime() + SESSION_DAYS * 864e5);
    const [session] = await db
      .insert(sessions)
      .values({
        userId: user.id,
        tokenHash: sha256Hex(token),
        createdAt: now,
        expiresAt,
        userAgent: c.req.header('user-agent')?.slice(0, 300),
        ip: clientIp(c)
      })
      .returning({ id: sessions.id });
    await db.insert(auditLog).values({ actorUserId: user.id, action: 'login', details: { sessionId: session!.id } });

    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      secure: deps.secureCookies,
      sameSite: 'Lax',
      path: '/',
      expires: expiresAt
    });
    return c.json({ ok: true, user: { id: user.id, email: user.email, name: user.name } });
  });

  const requireSession = createMiddleware<AuthEnv>(async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (!token) return c.json({ ok: false, error: 'auth_required' }, 401);
    const [row] = await db
      .select({ sessionId: sessions.id, id: users.id, email: users.email, name: users.name })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.tokenHash, sha256Hex(token)),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, deps.now()),
          eq(users.status, 'active')
        )
      )
      .limit(1);
    if (!row) {
      deleteCookie(c, SESSION_COOKIE, { path: '/' });
      return c.json({ ok: false, error: 'auth_required' }, 401);
    }
    c.set('user', row);
    await next();
  });

  app.post('/auth/logout', requireSession, async c => {
    await db.update(sessions).set({ revokedAt: deps.now() }).where(eq(sessions.id, c.get('user').sessionId));
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  app.get('/me', requireSession, async c => {
    const { id, email, name } = c.get('user');
    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, id), sql`${subscriptions.status} in ('active', 'cancelled')`))
      .limit(1);
    // Premium only while paid time remains; cancelled keeps access until expiry.
    const premium = sub?.plan === 'premium' && sub.expiresAt !== null && sub.expiresAt > deps.now();
    return c.json({
      ok: true,
      user: { id, email, name },
      plan: premium ? 'premium' : 'free',
      subscription: sub
        ? { plan: sub.plan, billing: sub.billing, status: sub.status, expiresAt: sub.expiresAt }
        : null
    });
  });

  return { routes: app, requireSession };
}

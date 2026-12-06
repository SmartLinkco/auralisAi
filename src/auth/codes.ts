/**
 * Emailed 6-digit codes, shared by member login and admin login.
 * Newest code only, 10-minute expiry, 60 s resend cooldown, locked after 5 wrong attempts.
 * Codes are stored as HMACs keyed by the server secret, with the purpose mixed in: a member login
 * code can never be used to pass the admin's email step, or the other way round.
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import { otpCodes } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { hmacHex, randomCode, safeEqualHex } from '../lib/crypto.js';
import { log } from '../lib/observe.js';
import type { Mail } from '../services/mailer.js';

export const CODE_MINUTES = 10;
const RESEND_COOLDOWN_S = 60;
const MAX_ATTEMPTS = 5;

export type CodePurpose = 'login' | 'admin';
export type IssueOutcome = 'sent' | 'cooldown' | 'race' | 'email_failed';
export type CheckOutcome =
  | { ok: true }
  | { ok: false; error: 'invalid_code' | 'code_expired'; attemptsLeft?: number }
  | { ok: false; error: 'code_locked' };

export function emailCodes(deps: Pick<Deps, 'db' | 'mailer' | 'secret' | 'alert' | 'now'>) {
  const { db } = deps;
  // 'login' keeps the original form, so codes issued before this change still verify.
  const hash = (userId: string, purpose: CodePurpose, code: string) =>
    hmacHex(deps.secret, purpose === 'login' ? `${userId}:${code}` : `${purpose}:${userId}:${code}`);

  async function issue(userId: string, purpose: CodePurpose, makeMail: (code: string) => Mail): Promise<IssueOutcome> {
    const now = deps.now();
    const [latest] = await db
      .select({ createdAt: otpCodes.createdAt })
      .from(otpCodes)
      .where(eq(otpCodes.userId, userId))
      .orderBy(desc(otpCodes.createdAt))
      .limit(1);
    if (latest && now.getTime() - latest.createdAt.getTime() < RESEND_COOLDOWN_S * 1000) return 'cooldown';

    const code = randomCode();
    await db
      .update(otpCodes)
      .set({ status: 'superseded' })
      .where(and(eq(otpCodes.userId, userId), eq(otpCodes.status, 'pending')));
    const [row] = await db
      .insert(otpCodes)
      .values({ userId, codeHash: hash(userId, purpose, code), createdAt: now, expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000) })
      .onConflictDoNothing() // a parallel request already issued one
      .returning({ id: otpCodes.id });
    if (!row) return 'race';

    try {
      await deps.mailer.send(makeMail(code));
      return 'sent';
    } catch (err) {
      log('error', 'login code email failed', { err });
      await deps.alert('login_email_failed', 'Login code emails are failing: users cannot log in', {
        error: err instanceof Error ? err.message : String(err)
      });
      await db.update(otpCodes).set({ status: 'superseded' }).where(eq(otpCodes.id, row.id));
      return 'email_failed';
    }
  }

  /** Checks a code and, if it is right, uses it up. Wrong guesses count toward the lock. */
  async function check(userId: string, purpose: CodePurpose, code: string): Promise<CheckOutcome> {
    const [otp] = await db
      .select()
      .from(otpCodes)
      .where(and(eq(otpCodes.userId, userId), eq(otpCodes.status, 'pending')))
      .limit(1);
    if (!otp) return { ok: false, error: 'invalid_code' };
    if (otp.expiresAt <= deps.now()) return { ok: false, error: 'code_expired' };

    if (!safeEqualHex(otp.codeHash, hash(userId, purpose, code))) {
      // Atomic: concurrent wrong guesses can't exceed the attempt limit.
      const [after] = await db
        .update(otpCodes)
        .set({
          attempts: sql`${otpCodes.attempts} + 1`,
          status: sql`case when ${otpCodes.attempts} + 1 >= ${MAX_ATTEMPTS} then 'locked'::otp_status else ${otpCodes.status} end`
        })
        .where(and(eq(otpCodes.id, otp.id), eq(otpCodes.status, 'pending')))
        .returning({ attempts: otpCodes.attempts, status: otpCodes.status });
      if (!after || after.status === 'locked') return { ok: false, error: 'code_locked' };
      return { ok: false, error: 'invalid_code', attemptsLeft: MAX_ATTEMPTS - after.attempts };
    }

    // Single use, even if two correct requests race.
    const [used] = await db
      .update(otpCodes)
      .set({ status: 'used' })
      .where(and(eq(otpCodes.id, otp.id), eq(otpCodes.status, 'pending')))
      .returning({ id: otpCodes.id });
    return used ? { ok: true } : { ok: false, error: 'invalid_code' };
  }

  return { issue, check };
}

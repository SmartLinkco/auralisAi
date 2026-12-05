import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');

/** Keyed hash for short secrets (6-digit codes): a database leak alone can't brute-force them. */
export const hmacHex = (secret: string, value: string) => createHmac('sha256', secret).update(value).digest('hex');

/** 256-bit random token for session cookies. */
export const randomToken = () => randomBytes(32).toString('base64url');

/** Uniform 6-digit code, leading zeros kept. */
export const randomCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

export function safeEqualHex(a: string, b: string) {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

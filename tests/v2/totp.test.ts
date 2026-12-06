import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, decryptSecret, encryptSecret, matchTotp, newRecoveryCodes, otpauthUri, totpAt } from '../../src/lib/totp.js';

// RFC 6238 appendix B test secret ("12345678901234567890") and its SHA-1 vectors (last 6 digits).
const RFC = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP', () => {
  it('matches the RFC 6238 test vectors', () => {
    expect(totpAt(RFC, Math.floor(59 / 30))).toBe('287082');
    expect(totpAt(RFC, Math.floor(1111111109 / 30))).toBe('081804');
    expect(totpAt(RFC, Math.floor(1234567890 / 30))).toBe('005924');
    expect(totpAt(RFC, Math.floor(2000000000 / 30))).toBe('279037');
  });

  it('round-trips base32', () => {
    const b = Buffer.from([0, 1, 2, 250, 255, 7, 9]);
    expect(base32Decode(base32Encode(b))).toEqual(b);
  });

  it('accepts one step of drift, and each step only once', () => {
    const now = new Date(1_234_567_890_000);
    const step = Math.floor(1234567890 / 30);
    expect(matchTotp(RFC, totpAt(RFC, step), now, null)).toBe(step);
    expect(matchTotp(RFC, totpAt(RFC, step - 1), now, null)).toBe(step - 1);
    expect(matchTotp(RFC, totpAt(RFC, step - 2), now, null)).toBeNull();
    expect(matchTotp(RFC, totpAt(RFC, step), now, step)).toBeNull(); // replay
    expect(matchTotp(RFC, '12345', now, null)).toBeNull();
  });

  it('encrypts secrets so the database alone cannot read them', () => {
    const sealed = encryptSecret('server-secret', RFC);
    expect(sealed).not.toContain(RFC);
    expect(decryptSecret('server-secret', sealed)).toBe(RFC);
    expect(() => decryptSecret('other-secret', sealed)).toThrow();
  });

  it('makes ten distinct recovery codes and a scannable link', () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}$/);
    expect(otpauthUri(RFC, 'a@b.c')).toMatch(/^otpauth:\/\/totp\/Auralis%20AI%20Admin%3Aa%40b\.c\?secret=[A-Z2-7]+&issuer=Auralis%20AI%20Admin/);
  });
});

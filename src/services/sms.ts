/**
 * SMS through Kalert (https://kalert.net/Developer/Documentation).
 * POST https://springback.kalert.net/api/messages/send with X-API-Key; one call takes many
 * recipients. Kalert answers 202 QUEUED and delivers asynchronously, refunding credits for
 * messages it fails to deliver. 1 credit per 160-character segment.
 *
 * Not retried: a repeat of a request that may already have been queued would text the
 * whole batch twice. A failed batch is released and reported instead.
 */
export interface SmsSender {
  /** queues one message to every recipient (E.164 numbers); throws SmsError on failure */
  send(recipients: string[], body: string): Promise<{ messageId?: string }>;
}

export class SmsError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export const KALERT_URL = 'https://springback.kalert.net';

export function kalertSms(apiKey: string, senderName: string, fetchImpl: typeof fetch = fetch, base = KALERT_URL): SmsSender {
  if (senderName.length > 11) throw new Error('Kalert sender IDs are at most 11 characters');
  return {
    async send(recipients, body) {
      const res = await fetchImpl(`${base}/api/messages/send`, {
        method: 'POST',
        headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'SMS', senderName, recipients, body }),
        signal: AbortSignal.timeout(15_000)
      });
      const text = await res.text();
      let json: { message?: string; messageId?: string; status?: unknown } = {};
      try {
        json = JSON.parse(text);
      } catch {}
      if (!res.ok) {
        const why =
          res.status === 402 ? 'Kalert credits used up' :
          res.status === 401 ? 'Kalert rejected the API key or the sender ID is not approved' :
          `Kalert error ${res.status}`;
        throw new SmsError(`${why}: ${json.message ?? text.slice(0, 200)}`, res.status);
      }
      return { messageId: json.messageId };
    }
  };
}

/**
 * Turns what users typed into E.164, or null if it is not a usable mobile number.
 * Ghana local numbers (0XX XXX XXXX) become +233XXXXXXXXX.
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, '');
  let n: string;
  if (/^0\d{9}$/.test(digits)) n = `+233${digits.slice(1)}`;
  else if (/^233\d{9}$/.test(digits)) n = `+${digits}`;
  else if (/^00\d{8,15}$/.test(digits)) n = `+${digits.slice(2)}`;
  else n = digits;
  if (/^\+233\d{9}$/.test(n)) return /^\+233[25]\d{8}$/.test(n) ? n : null; // Ghana mobiles are 02x/05x; 03x are landlines
  return /^\+[1-9]\d{7,14}$/.test(n) ? n : null;
}

/**
 * P1-09 observability without extra services:
 *  - log(): one JSON line per event, which Vercel's log view can search and filter
 *  - alert(): emails ALERT_EMAIL when something needs a human, at most once per kind per hour
 */
import type { Mailer } from '../services/mailer.js';
import type { RateLimiter } from '../services/rateLimit.js';

type Level = 'info' | 'warn' | 'error';

const errorFields = (err: unknown) =>
  err instanceof Error ? { error: err.message, stack: err.stack?.split('\n').slice(0, 6).join('\n') } : { error: String(err) };

export function log(level: Level, msg: string, fields: Record<string, unknown> = {}) {
  const { err, ...rest } = fields;
  const line = JSON.stringify({ level, msg, time: new Date().toISOString(), ...rest, ...(err === undefined ? {} : errorFields(err)) });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export type Alert = (kind: string, summary: string, details?: Record<string, unknown>) => Promise<void>;

/** Never throws: a broken alert channel must not break the request that raised it. */
export function emailAlerts(opts: { to?: string; mailer: Mailer; limiter: RateLimiter }): Alert {
  return async (kind, summary, details = {}) => {
    log('error', `alert: ${summary}`, { alert: kind, ...details });
    if (!opts.to) return;
    try {
      const gate = await opts.limiter.hit(`alert:${kind}`, 1, 3600);
      if (!gate.allowed) return;
      await opts.mailer.send({
        to: opts.to,
        subject: `[Auralis alert] ${summary}`.slice(0, 150),
        text:
          `${summary}\n\nKind: ${kind}\nTime: ${new Date().toISOString()}\n\n` +
          `${JSON.stringify(details, null, 2).slice(0, 4000)}\n\n` +
          `Further alerts of this kind are held back for an hour. Full details are in the Vercel logs.`
      });
    } catch (err) {
      log('error', 'alert email failed', { alert: kind, err });
    }
  };
}

export const noAlerts: Alert = async () => {};

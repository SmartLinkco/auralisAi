import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import type { Db } from '../../src/deps.js';
import { emailAlerts } from '../../src/lib/observe.js';
import { memoryLimiter } from '../../src/services/rateLimit.js';
import type { Mail } from '../../src/services/mailer.js';
import { runSignalJob } from '../../src/signals/job.js';
import { createTestApp, createTestDb } from './helpers.js';

let db: Db;
beforeAll(async () => {
  db = (await createTestDb()).db as unknown as Db;
});
afterEach(() => vi.restoreAllMocks());

describe('request logging', () => {
  it('writes one JSON line per request with a request id, and never the query string', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation(l => void lines.push(String(l)));
    const t = createTestApp(db);
    const res = await t.call('/email/unsubscribe?u=abc&t=secret-token');
    const entry = JSON.parse(lines.find(l => l.includes('"msg":"request"'))!);
    expect(entry).toMatchObject({ level: 'info', method: 'GET', path: '/api/v2/email/unsubscribe', status: 400 });
    expect(entry.requestId).toBe(res.headers.get('x-request-id'));
    expect(lines.join('\n')).not.toContain('secret-token');
  });
});

describe('health', () => {
  it('reports database, redis and which features are configured', async () => {
    const t = createTestApp(db);
    const res = await t.call('/health?deep=1');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      checks: { database: { ok: true }, redis: { ok: true } },
      features: { billing: true, recurringBilling: true, signalJob: false }
    });
  });

  it('answers 503 when a dependency is down', async () => {
    const t = createTestApp(db);
    const app = createApp({ ...t.deps, limiter: { hit: async () => { throw new Error('redis down'); } } });
    const res = await app.request('/api/v2/health?deep=1');
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, checks: { redis: { ok: false } } });
  });
});

describe('unhandled errors', () => {
  it('returns a request id, logs the error and alerts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = createTestApp(db);
    const brokenDb = new Proxy({}, { get: () => () => { throw new Error('db down'); } }) as unknown as Db;
    const app = createApp({ ...t.deps, db: brokenDb });
    const res = await app.request('/api/v2/auth/request-code', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a@example.com' })
    });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; requestId: string };
    expect(body).toMatchObject({ error: 'internal_error', requestId: expect.any(String) });
    expect(t.alerts[0]).toMatchObject({ kind: 'unhandled_error', details: { requestId: body.requestId, error: 'db down' } });
  });
});

describe('signal job alerts', () => {
  it('alerts when the job fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = createTestApp(db);
    t.advance(-2 * 864e5); // a weekday
    t.deps.marketData = { hourly: async () => { throw new Error('Twelve Data error: 401'); } };
    t.deps.ai = { model: 'x', propose: async () => null };
    await runSignalJob(t.deps);
    expect(t.alerts[0]).toMatchObject({ kind: 'signal_job_market_data', details: { reason: expect.stringMatching(/401/) } });
  });
});

describe('emailAlerts', () => {
  const setup = (to: string | undefined, fail = false) => {
    const sent: Mail[] = [];
    const mailer = {
      send: async (m: Mail) => { if (fail) throw new Error('resend down'); sent.push(m); },
      sendBatch: async () => {}
    };
    return { sent, alert: emailAlerts({ to, mailer, limiter: memoryLimiter() }) };
  };

  it('emails at most one alert per kind per hour', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { sent, alert } = setup('ops@example.com');
    await alert('paystack_webhook', 'Webhook failed', { eventKey: 'charge.success:R1' });
    await alert('paystack_webhook', 'Webhook failed again');
    await alert('signal_job_ai', 'AI failed');
    expect(sent.map(m => m.subject)).toEqual(['[Auralis alert] Webhook failed', '[Auralis alert] AI failed']);
    expect(sent[0]!.text).toContain('charge.success:R1');
  });

  it('only logs when ALERT_EMAIL is not set, and never throws if email fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const none = setup(undefined);
    await none.alert('x', 'y');
    expect(none.sent).toHaveLength(0);
    await expect(setup('ops@example.com', true).alert('x', 'y')).resolves.toBeUndefined();
  });
});

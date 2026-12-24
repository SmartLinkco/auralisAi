import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { log } from './lib/observe.js';
import { accountRoutes } from './account/routes.js';
import { adminAuth } from './admin/auth.js';
import { adminAutotradeRoutes } from './admin/autotrade.js';
import { adminGrokRoutes } from './admin/grok.js';
import { manualRoutes } from './admin/manual.js';
import { memberRoutes } from './admin/members.js';
import { adminRoutes } from './admin/routes.js';
import { adminSignalRoutes } from './admin/signals.js';
import { strategyRoutes } from './admin/strategy.js';
import { authRoutes } from './auth/routes.js';
import { autotradeRoutes } from './autotrade/routes.js';
import { reminderRoutes } from './billing/reminders.js';
import { billingRoutes } from './billing/routes.js';
import type { Deps } from './deps.js';
import { unsubscribeRoutes } from './emails/unsubscribe.js';
import { grokRoutes } from './integrations/mcp.js';
import { signalRoutes } from './signals/routes.js';

/**
 * Auralis API v2 (Phase 1). Mounted at /api/v2 on Vercel.
 * Dependencies are passed in so tests can use PGlite, a fake mailer and an in-memory limiter.
 */
export function createApp(deps: Deps) {
  const app = new Hono<{ Variables: { requestId: string } }>().basePath('/api/v2');

  // One JSON log line per request. Path only: query strings can hold tokens (unsubscribe links).
  app.use('*', async (c, next) => {
    const requestId = c.req.header('x-vercel-id') ?? randomUUID();
    c.set('requestId', requestId);
    const started = Date.now();
    await next();
    c.header('x-request-id', requestId);
    log(c.res.status >= 500 ? 'error' : 'info', 'request', {
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: Date.now() - started
    });
  });

  /**
   * GET /health            liveness
   * GET /health?deep=1     also checks Neon and Upstash; 503 if either fails (for uptime monitors)
   */
  app.get('/health', async c => {
    const base = { service: 'auralis-api', version: 'v2', time: new Date().toISOString() };
    if (!c.req.query('deep')) return c.json({ ok: true, ...base });
    const timed = async (fn: () => Promise<unknown>) => {
      const t = Date.now();
      try {
        await fn();
        return { ok: true, ms: Date.now() - t };
      } catch {
        return { ok: false, ms: Date.now() - t };
      }
    };
    const checks = {
      database: await timed(() => deps.db.execute(sql`select 1`)),
      redis: await timed(() => deps.limiter.hit('health', 1_000_000, 60))
    };
    const features = {
      billing: Boolean(deps.paystack.secretKey),
      recurringBilling: Boolean(deps.paystack.planCodes.monthly && deps.paystack.planCodes.annual),
      signalJob: Boolean(deps.marketData && deps.ai && deps.cronSecret),
      sms: Boolean(deps.sms)
    };
    const ok = checks.database.ok && checks.redis.ok;
    return c.json({ ok, ...base, checks, features }, ok ? 200 : 503);
  });

  const auth = authRoutes(deps);
  app.route('/', auth.routes);
  app.route('/', billingRoutes(deps, auth.requireSession));
  app.route('/', accountRoutes(deps, auth.requireSession));
  app.route('/', autotradeRoutes(deps, auth.requireSession));
  app.route('/', unsubscribeRoutes(deps));
  app.route('/', signalRoutes(deps));
  app.route('/', reminderRoutes(deps));
  app.route('/', grokRoutes(deps));
  const admin = adminAuth(deps);
  app.route('/', admin.routes);
  app.route('/', adminRoutes(deps, admin));
  app.route('/', memberRoutes(deps, admin));
  app.route('/', adminSignalRoutes(deps, admin));
  app.route('/', manualRoutes(deps, admin));
  app.route('/', strategyRoutes(deps, admin));
  app.route('/', adminGrokRoutes(deps, admin));
  app.route('/', adminAutotradeRoutes(deps, admin));

  app.notFound(c => c.json({ ok: false, error: 'not_found' }, 404));
  app.onError(async (err, c) => {
    const requestId = c.get('requestId');
    log('error', 'unhandled error', { requestId, path: c.req.path, err });
    await deps.alert('unhandled_error', `Server error on ${c.req.method} ${c.req.path}`, {
      requestId,
      error: err instanceof Error ? err.message : String(err)
    });
    return c.json({ ok: false, error: 'internal_error', requestId }, 500);
  });

  return app;
}

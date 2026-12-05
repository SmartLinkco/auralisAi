import { Hono } from 'hono';
import { authRoutes } from './auth/routes';
import { billingRoutes } from './billing/routes';
import type { Deps } from './deps';
import { unsubscribeRoutes } from './emails/unsubscribe';
import { signalRoutes } from './signals/routes';

/**
 * Auralis API v2 (Phase 1). Mounted at /api/v2 on Vercel.
 * Dependencies are passed in so tests can use PGlite, a fake mailer and an in-memory limiter.
 */
export function createApp(deps: Deps) {
  const app = new Hono().basePath('/api/v2');

  app.get('/health', c =>
    c.json({ ok: true, service: 'auralis-api', version: 'v2', time: new Date().toISOString() })
  );

  const auth = authRoutes(deps);
  app.route('/', auth.routes);
  app.route('/', billingRoutes(deps, auth.requireSession));
  app.route('/', unsubscribeRoutes(deps));
  app.route('/', signalRoutes(deps));

  app.notFound(c => c.json({ ok: false, error: 'not_found' }, 404));
  app.onError((err, c) => {
    console.error('Unhandled API error', err);
    return c.json({ ok: false, error: 'internal_error' }, 500);
  });

  return app;
}

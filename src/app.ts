import { Hono } from 'hono';

/**
 * Auralis API v2 (Phase 1). Mounted at /api/v2 on Vercel.
 * Routes are added per work item: auth (P1-03), billing webhooks (P1-05), signals, …
 */
export const app = new Hono().basePath('/api/v2');

app.get('/health', c =>
  c.json({
    ok: true,
    service: 'auralis-api',
    version: 'v2',
    time: new Date().toISOString()
  })
);

app.notFound(c => c.json({ ok: false, error: 'not_found' }, 404));

app.onError((err, c) => {
  console.error('Unhandled API error', err);
  return c.json({ ok: false, error: 'internal_error' }, 500);
});

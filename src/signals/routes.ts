/**
 *  GET|POST /cron/signals   runs the signal job. Requires `Authorization: Bearer <CRON_SECRET>`,
 *                           which is what Vercel Cron sends; QStash or any scheduler can send it too.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import type { Deps } from '../deps.js';
import { runSignalJob } from './job.js';

const digest = (v: string) => createHash('sha256').update(v).digest();

export function signalRoutes(deps: Deps) {
  const app = new Hono();

  app.on(['GET', 'POST'], '/cron/signals', async c => {
    if (!deps.cronSecret) return c.json({ ok: false, error: 'cron_not_configured' }, 503);
    const given = c.req.header('authorization') ?? '';
    if (!timingSafeEqual(digest(given), digest(`Bearer ${deps.cronSecret}`))) {
      return c.json({ ok: false, error: 'unauthorized' }, 401);
    }
    const result = await runSignalJob(deps);
    return c.json({ ok: true, ...result });
  });

  return app;
}

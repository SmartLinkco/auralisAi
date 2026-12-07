/**
 *  GET|POST /cron/signals    runs the signal job (skipped while paused from the admin)
 *  GET|POST /cron/outcomes   runs the outcome tracker (P2-08)
 * Both require `Authorization: Bearer <CRON_SECRET>` (QStash forwards it).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import type { Deps } from '../deps.js';
import { auditLog } from '../db/schema.js';
import { signalsPause } from '../lib/settings.js';
import { runSignalJob } from './job.js';
import { runOutcomeTracker } from './outcomes.js';

const digest = (v: string) => createHash('sha256').update(v).digest();

export function signalRoutes(deps: Deps) {
  const app = new Hono();

  const authorized = (header: string | undefined) =>
    Boolean(deps.cronSecret) && timingSafeEqual(digest(header ?? ''), digest(`Bearer ${deps.cronSecret}`));

  app.on(['GET', 'POST'], '/cron/signals', async c => {
    if (!deps.cronSecret) return c.json({ ok: false, error: 'cron_not_configured' }, 503);
    if (!authorized(c.req.header('authorization'))) return c.json({ ok: false, error: 'unauthorized' }, 401);
    // Paused from the admin: skip, but leave a trace so the overview shows why nothing ran.
    const pause = await signalsPause(deps.db);
    if (pause.paused) {
      await deps.db.insert(auditLog).values({ action: 'signal_job', details: { outcome: 'paused', reason: pause.reason ?? null } });
      return c.json({ ok: true, outcome: 'paused' });
    }
    const result = await runSignalJob(deps);
    return c.json({ ok: true, ...result });
  });

  app.on(['GET', 'POST'], '/cron/outcomes', async c => {
    if (!deps.cronSecret) return c.json({ ok: false, error: 'cron_not_configured' }, 503);
    if (!authorized(c.req.header('authorization'))) return c.json({ ok: false, error: 'unauthorized' }, 401);
    const result = await runOutcomeTracker(deps);
    return c.json({ ok: true, ...result });
  });

  return app;
}

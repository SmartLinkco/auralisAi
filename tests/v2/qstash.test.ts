import { describe, expect, it } from 'vitest';
import { CRON, JOBS, scheduleRequest, SCHEDULE_ID } from '../../scripts/qstash-schedule.js';

describe('QStash schedule', () => {
  const req = scheduleRequest({ QSTASH_TOKEN: 'qtok', APP_URL: 'https://site.test/', CRON_SECRET: 'cs' });

  it('targets the cron endpoint on the site', () => {
    expect(req.destination).toBe('https://site.test/api/v2/cron/signals');
    expect(req.url).toBe('https://qstash.upstash.io/v2/schedules/https://site.test/api/v2/cron/signals');
  });

  it('forwards the cron secret the endpoint checks, and is idempotent by id', () => {
    expect(req.init.headers).toMatchObject({
      Authorization: 'Bearer qtok',
      'Upstash-Forward-Authorization': 'Bearer cs',
      'Upstash-Schedule-Id': SCHEDULE_ID,
      'Upstash-Cron': CRON,
      'Upstash-Method': 'POST'
    });
  });

  it('schedules the outcome tracker at :35 on its own endpoint', () => {
    const r = scheduleRequest({ QSTASH_TOKEN: 'q', APP_URL: 'https://site.test', CRON_SECRET: 'cs' }, JOBS[1]);
    expect(r.destination).toBe('https://site.test/api/v2/cron/outcomes');
    expect(r.init.headers).toMatchObject({ 'Upstash-Cron': '35 * * * *', 'Upstash-Schedule-Id': 'auralis-outcome-tracker', 'Upstash-Forward-Authorization': 'Bearer cs' });
  });
});

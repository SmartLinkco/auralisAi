import { describe, expect, it } from 'vitest';
import { CRON, scheduleRequest, SCHEDULE_ID } from '../../scripts/qstash-schedule.js';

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
});

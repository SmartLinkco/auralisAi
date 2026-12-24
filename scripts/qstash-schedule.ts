/**
 * Creates (or updates) the Upstash QStash schedule that runs the signal job. Vercel Hobby only
 * allows cron once a day, so QStash calls /api/v2/cron/signals instead.
 *
  * Signal job every hour at :05; outcome tracker at :35.
 * Signal job: every hour at :05 (just after the hourly candle closes). The job itself skips weekends, keeps
 * 4 hours between signals and allows one run at a time, so extra calls cost nothing but
 * 8 Twelve Data credits each (192/day of the free 800); the AI is only called for a setup.
 *
 * QStash forwards `Authorization: Bearer <CRON_SECRET>` (Upstash-Forward-Authorization), which
 * is what the endpoint checks. Re-running replaces the schedule with the same id.
 *
 *   npx tsx --env-file=.env.local scripts/qstash-schedule.ts
 *
 * Needs QSTASH_TOKEN (Upstash console -> QStash), APP_URL and CRON_SECRET.
 * The site must be deployed with the same CRON_SECRET, or every call answers 401.
 */
export const SCHEDULE_ID = 'auralis-signal-job';
export const CRON = '5 * * * *';

/**
 * Every scheduled job. The outcome tracker runs at :35, half an hour after the signal job, so
 * the two never share a Twelve Data minute (free plan: 8 credits a minute).
 */
export const JOBS = [
  { id: SCHEDULE_ID, cron: CRON, path: '/api/v2/cron/signals' },
  { id: 'auralis-outcome-tracker', cron: '35 * * * *', path: '/api/v2/cron/outcomes' },
  // Grok Bot research routine (shadow): 4 runs each weekday, at :20 so it never shares a Twelve
  // Data minute with the jobs above
  { id: 'auralis-grok-gold', cron: '17 7,11,15,19 * * 1-5', path: '/api/v2/cron/grok-gold' },
  { id: 'auralis-grok-research', cron: '20 7,11,15,19 * * 1-5', path: '/api/v2/cron/grok' },
  // Renewal reminders: hourly; the job itself only sends 08:00-20:00 GMT (no price data used)
  { id: 'auralis-renewal-reminders', cron: '50 * * * *', path: '/api/v2/cron/reminders' }
] as const;

export function scheduleRequest(
  env: { QSTASH_URL?: string; QSTASH_TOKEN: string; APP_URL: string; CRON_SECRET: string },
  job: { id: string; cron: string; path: string } = JOBS[0]
) {
  const base = (env.QSTASH_URL || 'https://qstash.upstash.io').replace(/\/$/, '');
  const destination = `${env.APP_URL.replace(/\/$/, '')}${job.path}`;
  return {
    url: `${base}/v2/schedules/${destination}`,
    init: {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.QSTASH_TOKEN}`,
        'Upstash-Cron': job.cron,
        'Upstash-Schedule-Id': job.id,
        'Upstash-Method': 'POST',
        'Upstash-Retries': '1',
        'Upstash-Timeout': '60s',
        'Upstash-Forward-Authorization': `Bearer ${env.CRON_SECRET}`
      }
    },
    destination
  };
}

async function main() {
  const missing = ['QSTASH_TOKEN', 'APP_URL', 'CRON_SECRET'].filter(k => !process.env[k]);
  if (missing.length) throw new Error(`Set ${missing.join(', ')}`);
  for (const job of JOBS) {
    const { url, init, destination } = scheduleRequest(process.env as never, job);
    const res = await fetch(url, init);
    const body = await res.text();
    if (!res.ok) throw new Error(`QStash ${res.status}: ${body.slice(0, 300)}`);
    console.log(`Schedule ${job.id}: ${job.cron} (UTC) -> POST ${destination}\n${body}`);
  }
}

if (process.argv[1]?.endsWith('qstash-schedule.ts')) await main();

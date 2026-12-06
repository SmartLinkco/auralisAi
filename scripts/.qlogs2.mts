const e = process.env;
const base = (e.QSTASH_URL || 'https://qstash.upstash.io').replace(/\/$/, '');
const START = Date.now(); const deadline = Date.now() + 70 * 60e3;
while (Date.now() < deadline) {
  const r = await fetch(`${base}/v2/logs?scheduleId=auralis-signal-job`, { headers: { Authorization: `Bearer ${e.QSTASH_TOKEN}` } });
  const j: any = await r.json().catch(() => ({}));
  const evs: any[] = j.events ?? j.logs ?? [];
  const done = evs.filter(x => x.time > START && ['DELIVERED', 'ERROR', 'FAILED', 'RETRY'].includes(x.state));
  if (done.length) {
    for (const x of done.slice(0, 3)) console.log(x.state, 'HTTP', x.responseStatus ?? '-', String(x.responseBody ?? x.error ?? '').slice(0, 250), new Date(x.time).toISOString());
    process.exit(0);
  }
  await new Promise(res => setTimeout(res, 30_000));
}
console.log('no delivery seen in 70 minutes');

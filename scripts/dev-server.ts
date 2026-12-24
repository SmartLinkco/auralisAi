/**
 * Local preview of the whole site with nothing external: the built pages plus the real API,
 * on an in-memory Postgres (PGlite) with every migration applied.
 *
 *   npm run build --prefix web && node scripts/build-static.mjs && npx tsx scripts/dev-server.ts
 *                                                                    -> http://localhost:3000
 *
 * - Emails are printed here instead of sent (login codes appear in this terminal).
 * - Paystack is pretend: "Pay" goes straight back to the dashboard and, 3 seconds later, a
 *   correctly signed charge.success webhook is sent to the API, as Paystack would.
 * - A sample signal and tip are added so the dashboard has something to show.
 * Nothing touches Neon, Resend, Paystack, Kalert or Upstash.
 */
import { eq } from 'drizzle-orm';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { createApp } from '../src/app.js';
import type { Paystack } from '../src/billing/paystack.js';
import { PLANS } from '../src/billing/plans.js';
import * as schema from '../src/db/schema.js';
import type { Db, Deps } from '../src/deps.js';
import { memoryLimiter } from '../src/services/rateLimit.js';

const PORT = Number(process.env.PORT || 3000);
const ORIGIN = `http://localhost:${PORT}`;
const PAYSTACK_SECRET = 'sk_test_local_dev_server';

const client = new PGlite();
const db = drizzle(client, { schema });
await migrate(db, { migrationsFolder: './drizzle' });
// A sample member for the admin's Members screen.
{
  const [ama] = await db.insert(schema.users).values({ email: 'ama.mensah@example.com', name: 'Ama Mensah', phone: '+233241234567' }).returning();
  await db.insert(schema.subscriptions).values({ userId: ama!.id, plan: 'free' });
  await db.insert(schema.payments).values({ userId: ama!.id, reference: 'dev_ama_1', amountMinor: 29900, currency: 'GHS', status: 'success', paidAt: new Date(Date.now() - 40 * 864e5) });
}

// A local Owner for /admin: log in as owner@auralis.local (the codes print here).
{
  const [owner] = await db.insert(schema.users).values({ email: 'owner@auralis.local', name: 'Local Owner' }).returning();
  await db.insert(schema.subscriptions).values({ userId: owner!.id, plan: 'free' });
  await db.insert(schema.admins).values({ userId: owner!.id, role: 'owner' });
  await db.insert(schema.payments).values(
    Array.from({ length: 9 }, (_, i) => ({
      userId: owner!.id,
      reference: `dev_${i}`,
      amountMinor: i % 3 ? 29900 : 287040,
      currency: 'GHS',
      status: 'success' as const,
      paidAt: new Date(Date.now() - i * 3.1 * 864e5)
    }))
  );
}

await db.insert(schema.signals).values([
  {
    type: 'tip', title: 'Understanding Support & Resistance Zones',
    insight: 'Support and resistance zones are price levels where the market has historically shown strong reactions. These zones act as psychological barriers where buyers and sellers battle for control. Mastering these zones is crucial for timing entries and exits. • Mark major horizontal levels where price reversed multiple times • Look for confluence with round numbers (1.1000, 1.2000, etc.) • Stronger zones have more touches and longer consolidation periods • When support breaks, it often becomes resistance (and vice versa) • Enter near support in uptrends, near resistance in downtrends',
    generator: 'dev', status: 'live', createdAt: new Date(Date.now() - 2 * 3600e3)
  },
  {
    type: 'tip', title: 'Risk 1-2% per trade', insight: 'Size every position so a stop-out costs at most 1-2% of your account.',
    generator: 'dev', status: 'live', createdAt: new Date(Date.now() - 30 * 3600e3)
  },
  {
    type: 'signal', pair: 'EUR/JPY', direction: 'SELL', entry: '174.076', stopLoss: '174.16', takeProfit: '173.467',
    confidence: 92, insight: 'Price rejected a bearish H4 order block in premium.', generator: 'dev', status: 'live',
    analysis: { riskReward: 7.2 }, createdAt: new Date(Date.now() - 3600e3),
    orderType: 'sell_limit', refPrice: '174.02', validUntil: new Date(Date.now() + 23 * 3600e3),
    lastPrice: '174.03', checkedAt: new Date(Date.now() - 25 * 60e3)
  }
] as never);

// A few closed signals on earlier days, so History and its filters have something to show.
const DAY = 24 * 3600e3;
const past = [
  { pair: 'GBP/USD', direction: 'BUY', entry: '1.27415', stopLoss: '1.2718', takeProfit: '1.2799', result: 'tp_hit', exit: '1.2799', pips: '57.5', days: 1 },
  { pair: 'USD/JPY', direction: 'SELL', entry: '151.842', stopLoss: '152.21', takeProfit: '150.93', result: 'sl_hit', exit: '152.21', pips: '-36.8', days: 2 },
  { pair: 'AUD/USD', direction: 'BUY', entry: '0.65872', stopLoss: '0.6569', takeProfit: '0.6633', result: 'tp_hit', exit: '0.6633', pips: '45.8', days: 3 },
  { pair: 'EUR/USD', direction: 'SELL', entry: '1.0845', stopLoss: '1.0871', takeProfit: '1.0791', result: 'expired', exit: '1.0832', pips: '13', days: 8 }
] as const;
for (const p of past) {
  const at = new Date(Date.now() - p.days * DAY);
  const [row] = await db
    .insert(schema.signals)
    .values({
      type: 'signal', pair: p.pair, direction: p.direction, entry: p.entry, stopLoss: p.stopLoss, takeProfit: p.takeProfit,
      confidence: 88, insight: 'Development sample.', generator: 'dev', status: p.result === 'expired' ? 'expired' : 'closed', createdAt: at
    })
    .returning({ id: schema.signals.id });
  await db.insert(schema.signalOutcomes).values({
    signalId: row!.id, result: p.result, exitPrice: p.exit, pips: p.pips, closedAt: new Date(at.getTime() + 6 * 3600e3)
  });
}

let app: ReturnType<typeof createApp>;
const paystack: Paystack = {
  secretKey: PAYSTACK_SECRET,
  planCodes: { monthly: 'PLN_dev_monthly', annual: 'PLN_dev_annual' },
  planAmount: async code => ({ amountMinor: PLANS[code === 'PLN_dev_annual' ? 'annual' : 'monthly'].amountMinor, currency: 'GHS' }),
  async initialize(req) {
    console.log(`[paystack] checkout ${req.reference}: GHS ${req.amountMinor / 100} for ${req.email}; confirming in 3 s`);
    setTimeout(async () => {
      const raw = JSON.stringify({
        event: 'charge.success',
        data: {
          id: Date.now(), reference: req.reference, status: 'success', amount: req.amountMinor, currency: req.currency,
          paid_at: new Date().toISOString(), customer: { email: req.email }, metadata: req.metadata
        }
      });
      const res = await app.request('/api/v2/webhooks/paystack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-paystack-signature': createHmac('sha512', PAYSTACK_SECRET).update(raw).digest('hex') },
        body: raw
      });
      console.log(`[paystack] webhook -> ${res.status} ${await res.text()}`);
    }, 3000);
    return { authorizationUrl: req.callbackUrl ?? `${ORIGIN}/dashboard.html?payment=processing`, reference: req.reference };
  },
  async disableSubscription(code) {
    console.log(`[paystack] subscription ${code} disabled`);
  }
};

const deps: Deps = {
  db: db as unknown as Db,
  mailer: {
    async send(m) {
      console.log(`\n[email] to ${m.to}: ${m.subject}\n${m.text.split('\n').slice(0, 6).join('\n')}\n`);
    },
    async sendBatch(ms) {
      for (const m of ms) console.log(`[email] to ${m.to}: ${m.subject}`);
    }
  },
  limiter: memoryLimiter(),
  alert: async (kind, summary) => console.log(`[alert] ${kind}: ${summary}`),
  paystack,
  appUrl: ORIGIN,
  // fixed sample prices so manual signals can be previewed locally (no real market data here)
  marketData: {
    hourly: async pairs => {
      const px: Record<string, number> = { 'EUR/USD': 1.1, 'GBP/USD': 1.27, 'USD/JPY': 150, 'GBP/JPY': 190, 'AUD/USD': 0.66, 'USD/CAD': 1.36, 'EUR/JPY': 165, 'AUD/JPY': 99 };
      return Object.fromEntries(pairs.map(p => [p, [{ time: new Date(), open: px[p]!, high: px[p]!, low: px[p]!, close: px[p]! }]]));
    }
  },
  sms: { send: async (to, body) => (console.log(`[sms] to ${to.length}: ${body}`), {}) },
  enquiryTo: 'sales@localhost',
  // pretend Grok setup: the connector works locally; the webhook goes nowhere
  grok: { connectorToken: 'local-grok-token', webhookUrl: 'http://localhost:9/grok-webhook', webhookKey: 'local' },
  cronSecret: 'local-cron-secret',
  secret: 'local-dev-secret-not-for-production',
  secureCookies: false,
  now: () => new Date()
};
app = createApp(deps);

// A sample Grok research report with shadow trades, for the Grok research screen.
{
  const [rep] = await db
    .insert(schema.grokReports)
    .values({
      generatedAt: new Date(Date.now() - 3 * 3600e3),
      proposed: 3,
      accepted: 2,
      createdAt: new Date(Date.now() - 3 * 3600e3),
      analysis: [
        { pair: 'EUR/USD', bias: 'up', conviction: 72, reasons: ['ECB speakers lean hawkish after firm core inflation', 'Dollar softer on weaker US jobless claims'], events: [{ at: '13:30 UTC', name: 'US CPI', impact: 'high' }], sources: [{ url: 'https://www.ecb.europa.eu/press', title: 'ECB press' }, { url: 'https://x.com/example/status/1' }] },
        { pair: 'USD/JPY', bias: 'down', conviction: 64, reasons: ['BoJ rate-hike talk picking up', 'Yields easing'], events: [], sources: [{ url: 'https://www.boj.or.jp/en/' }] },
        { pair: 'XAU/USD', bias: 'up', conviction: 58, reasons: ['Real yields falling', 'Central-bank buying continues'], events: [], sources: [] },
        { pair: 'GBP/USD', bias: 'none', conviction: 30, reasons: ['Mixed UK data; no clear driver'], events: [], sources: [] }
      ]
    })
    .returning({ id: schema.grokReports.id });
  const base = { reportId: rep!.id, source: 'grok_bot' };
  await db.insert(schema.shadowSignals).values([
    { ...base, pair: 'EUR/USD', direction: 'BUY', entry: '1.1003', stopLoss: '1.0973', takeProfit: '1.1063', confidence: 74, reason: 'Hawkish ECB and a held pullback into the H4 order block.', status: 'open', orderType: 'buy_limit', refPrice: '1.1010', validUntil: new Date(Date.now() + 21 * 3600e3), checkedAt: new Date(Date.now() - 25 * 60e3), createdAt: new Date(Date.now() - 3 * 3600e3) },
    { ...base, pair: 'USD/CAD', direction: 'SELL', entry: '1.3600', stopLoss: '1.3620', takeProfit: '1.3560', confidence: 58, reason: 'Oil higher lifts the loonie.', status: 'rejected', rejectReason: 'A shadow trade on USD/CAD is still open.', orderType: 'market', result: 'tp_hit', exitPrice: '1.3560', pips: '40.0', closedAt: new Date(Date.now() - 5 * 3600e3), createdAt: new Date(Date.now() - 20 * 3600e3) },
    { ...base, pair: 'USD/JPY', direction: 'SELL', entry: '150.05', stopLoss: '150.55', takeProfit: '149.05', confidence: 66, reason: 'BoJ talk and easing yields.', status: 'closed', result: 'tp_hit', exitPrice: '149.05', pips: '100.0', closedAt: new Date(Date.now() - 3600e3), createdAt: new Date(Date.now() - 30 * 3600e3) },
    { ...base, pair: 'GBP/USD', direction: 'BUY', entry: '1.3000', stopLoss: '1.2900', takeProfit: '1.3200', confidence: 55, reason: 'Breakout attempt.', status: 'rejected', rejectReason: 'Entry 1.3 is 2.36% from the price 1.27; the limit is 0.3%.', createdAt: new Date(Date.now() - 3 * 3600e3) }
  ] as never);
  await db.insert(schema.auditLog).values({ action: 'grok_trigger', details: { outcome: 'started', status: 200, pairs: 9 }, createdAt: new Date(Date.now() - 3.1 * 3600e3) });
}

// Sample auto-trading for kofi@auralis.local (Premium): one connected demo account with activity.
{
  const [kofi] = await db.insert(schema.users).values({ email: 'kofi@auralis.local', name: 'Kofi Boateng', phone: '+233201234567' }).returning();
  await db.insert(schema.subscriptions).values({ userId: kofi!.id, plan: 'premium', billing: 'monthly', expiresAt: new Date(Date.now() + 20 * 864e5) });
  const { DEFAULT_SETTINGS } = await import('../src/autotrade/settings.js');
  const [acct] = await db
    .insert(schema.tradingAccounts)
    .values({
      userId: kofi!.id, label: 'Exness demo', keyHash: 'dev-only', keyPrefix: 'aur_Xk3f9Q', enabled: true, enabledAt: new Date(Date.now() - 3 * 864e5),
      consentAt: new Date(Date.now() - 3 * 864e5), settings: DEFAULT_SETTINGS, broker: 'Exness Technologies Ltd', server: 'Exness-MT5Trial9', login: '81234567',
      accountType: 'demo', currency: 'USD', balance: '10234.50', equity: '10251.10', eaVersion: '1.00', lastSeenAt: new Date(Date.now() - 20_000)
    })
    .returning();
  const sigs = await db.select().from(schema.signals).where(eq(schema.signals.type, 'signal')).limit(3);
  const rows = [
    { status: 'filled', lots: '0.17', price: '1.10012', ticket: '5512901' },
    { status: 'closed', lots: '0.12', profit: '48.20', ticket: '5512644' },
    { status: 'skipped', reason: 'Price is 7.4 pips from the entry (your limit is 5.0)' }
  ] as const;
  for (const [i, s] of sigs.entries()) {
    await db.insert(schema.tradeExecutions).values({ accountId: acct!.id, signalId: s.id, ...rows[i % rows.length], createdAt: new Date(Date.now() - (i + 1) * 5 * 3600e3) } as never);
  }
}

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain', '.json': 'application/json', '.xml': 'application/xml'
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', ORIGIN);
  if (url.pathname.startsWith('/api/v2')) {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const r = await app.request(url.pathname + url.search, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body
    });
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  // Same as Vercel with cleanUrls: /pricing and /pricing.html both serve public/pricing.html.
  const clean = url.pathname === '/' ? '/index' : url.pathname.replace(/\/$/, '');
  const candidates = extname(clean) ? [clean] : [`${clean}.html`, `${clean}/index.html`];
  for (const c of candidates) {
    const path = normalize(join('public', c));
    if (!path.startsWith('public')) return void res.writeHead(400).end();
    try {
      const file = await readFile(path);
      res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' });
      res.end(file);
      return;
    } catch {
      /* try the next form */
    }
  }
  const notFound = await readFile('public/404.html').catch(() => null);
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }).end(notFound ?? 'Not found');
}).listen(PORT, () => console.log(`Auralis local preview on ${ORIGIN} (in-memory data, nothing sent)`));

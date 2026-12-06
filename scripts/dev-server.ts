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
await db.insert(schema.signals).values([
  {
    type: 'tip', title: 'Risk 1-2% per trade', insight: 'Size every position so a stop-out costs at most 1-2% of your account.',
    generator: 'dev', status: 'live', createdAt: new Date(Date.now() - 3 * 3600e3)
  },
  {
    type: 'signal', pair: 'EUR/JPY', direction: 'SELL', entry: '174.076', stopLoss: '174.16', takeProfit: '173.467',
    confidence: 92, insight: 'Price rejected a bearish H4 order block in premium.', generator: 'dev', status: 'live',
    analysis: { riskReward: 7.2 }, createdAt: new Date(Date.now() - 3600e3)
  }
]);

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
  enquiryTo: 'sales@localhost',
  secret: 'local-dev-secret-not-for-production',
  secureCookies: false,
  now: () => new Date()
};
app = createApp(deps);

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

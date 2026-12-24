/**
 * The Auralis custom connector for the Grok Bot: a minimal MCP server (Streamable HTTP, stateless,
 * JSON responses) at
 *
 *   POST /integrations/grok/mcp      Authorization: Bearer <GROK_CONNECTOR_TOKEN>
 *
 * Tools:
 *   get_market_snapshot   live prices and the Auralis engine's reading for the 8 pairs
 *   submit_report         the Bot's per-pair analysis and proposed trades (stored as shadow)
 *
 * Plus the cron route that starts the Bot's routine:
 *
 *   GET|POST /cron/grok              Authorization: Bearer <CRON_SECRET> (QStash)
 *   GET|POST /cron/grok-gold         same; fetches gold's price a few minutes earlier
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { auditLog } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { buildSnapshot, GROK_PAIRS, liveJobMinute, recentSnapshot, refreshGold, reportSchema, submitReport, triggerGrokBot } from './grok.js';

const digest = (v: string) => createHash('sha256').update(v).digest();
const sameSecret = (header: string | undefined, secret: string | undefined) =>
  Boolean(secret) && timingSafeEqual(digest(header ?? ''), digest(`Bearer ${secret}`));

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_BODY = 200_000;

const TOOLS = [
  {
    name: 'get_market_snapshot',
    title: 'Auralis market snapshot',
    description:
      'Live prices (latest hourly close) and the Auralis engine\'s structure reading for the 8 forex pairs and gold (XAU/USD): H4 and D1 trend, premium/discount zone, order blocks near price, recent liquidity sweep, the engine\'s setup score and direction. Also the rules a trade must meet (minimum risk:reward, maximum entry distance from the price) and how trades become orders (rules.orders: market, limit or stop, and how long each stays valid). Use this if the webhook body had no snapshot or it is older than 20 minutes.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'submit_report',
    title: 'Submit research report',
    description:
      'Deliver the research run once: per-pair analysis and any proposed trades. Trades are checked like manual signals (market open, levels on the right sides, the minimum risk:reward, entry within the allowed distance of the snapshot price, one open trade per pair) and recorded as shadow trades to be scored against real prices. Each becomes a market, limit or stop order from where its entry sits against the price, valid for a limited time (rules.orders); not reached in time it is not filled, and it is cancelled if the take profit or stop loss comes first. When snapshot.rules.live is true, the most confident accepted trade on a member pair with confidence at least rules.minConfidence is also sent to members as a live signal (at most one per run, none within rules.signalGapHours of the last signal). The reply lists what was accepted, rejected and sent live.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        generatedAt: { type: 'string', description: 'ISO time of the research' },
        analysis: {
          type: 'array',
          maxItems: GROK_PAIRS.length,
          items: {
            type: 'object',
            required: ['pair', 'bias', 'conviction'],
            properties: {
              pair: { type: 'string', enum: [...GROK_PAIRS] },
              bias: { type: 'string', enum: ['up', 'down', 'none'] },
              conviction: { type: 'number', minimum: 0, maximum: 100 },
              events: {
                type: 'array',
                maxItems: 10,
                items: {
                  type: 'object',
                  required: ['name'],
                  properties: { at: { type: 'string' }, name: { type: 'string' }, impact: { type: 'string', enum: ['low', 'medium', 'high'] } }
                }
              },
              reasons: { type: 'array', maxItems: GROK_PAIRS.length, items: { type: 'string' } },
              sources: {
                type: 'array',
                maxItems: 10,
                items: { type: 'object', required: ['url'], properties: { url: { type: 'string' }, at: { type: 'string' }, title: { type: 'string' } } }
              }
            }
          }
        },
        signals: {
          type: 'array',
          maxItems: GROK_PAIRS.length,
          items: {
            type: 'object',
            required: ['pair', 'direction', 'entry', 'stopLoss', 'takeProfit', 'reason'],
            properties: {
              pair: { type: 'string', enum: [...GROK_PAIRS] },
              direction: { type: 'string', enum: ['BUY', 'SELL'] },
              entry: { type: 'number' },
              stopLoss: { type: 'number' },
              takeProfit: { type: 'number' },
              confidence: { type: 'integer', minimum: 0, maximum: 100 },
              reason: { type: 'string' }
            }
          }
        }
      }
    }
  }
];

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const ok = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const err = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const text = (t: string, isError = false, structured?: unknown) => ({
  content: [{ type: 'text', text: t }],
  ...(structured ? { structuredContent: structured } : {}),
  ...(isError ? { isError: true } : {})
});

export function grokRoutes(deps: Deps) {
  const app = new Hono();

  async function callTool(name: string, args: unknown) {
    if (name === 'get_market_snapshot') {
      const cached = await recentSnapshot(deps);
      if (cached) return text(JSON.stringify(cached), false, cached);
      if (liveJobMinute(deps.now())) return text('Prices are being refreshed by the hourly jobs. Try again in 5 minutes.', true);
      const fresh = await deps.limiter.hit('grok-snapshot', 4, 3600);
      if (!fresh.allowed) return text('Too many fresh snapshots this hour. Use the one from the webhook body.', true);
      try {
        const snap = await buildSnapshot(deps);
        return text(JSON.stringify(snap), false, snap);
      } catch (e) {
        return text(`Could not get prices: ${String(e).slice(0, 200)}`, true);
      }
    }
    if (name === 'submit_report') {
      const parsed = reportSchema.safeParse(args ?? {});
      if (!parsed.success) {
        const i = parsed.error.issues[0];
        return text(`Report not accepted: ${i ? `${i.path.join('.') || 'report'}: ${i.message}` : 'invalid'}. Fix it and submit again.`, true);
      }
      const r = await submitReport(deps, parsed.data);
      const lines = [
        `Report ${r.reportId} saved: ${parsed.data.analysis.length} pairs analysed, ${r.accepted.length} trade(s) accepted as shadow, ${r.rejected.length} rejected.`,
        ...r.accepted.map(a => `Accepted: ${a.direction} ${a.pair}`),
        ...r.rejected.map(x => `Rejected: ${x.direction} ${x.pair}: ${x.reason}`),
        ...(r.live ? ['signalId' in r.live ? `Sent live to members: ${r.live.direction} ${r.live.pair}` : `Not sent live: ${r.live.none}`] : [])
      ];
      return text(lines.join('\n'), false, r);
    }
    return null;
  }

  async function handle(m: Rpc) {
    const id = m.id;
    const notification = id === undefined;
    if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') return notification ? null : err(id, -32600, 'Invalid request');
    switch (m.method) {
      case 'initialize': {
        const asked = String(m.params?.protocolVersion ?? '');
        return ok(id, {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'auralis', title: 'Auralis AI', version: '1.0.0' },
          instructions:
            'Auralis AI forex research connector. Read prices with get_market_snapshot (or use the snapshot in the webhook body), research news and X, then call submit_report once per run. Proposed trades are recorded as shadow trades and scored against real prices; when the snapshot says rules.live is true, the best qualifying trade is also sent to members.'
        });
      }
      case 'ping':
        return ok(id, {});
      case 'tools/list':
        return ok(id, { tools: TOOLS });
      case 'tools/call': {
        const name = String(m.params?.name ?? '');
        const result = await callTool(name, m.params?.arguments);
        if (!result) return err(id, -32602, `Unknown tool: ${name}`);
        return ok(id, result);
      }
      default:
        if (m.method.startsWith('notifications/')) return null;
        return notification ? null : err(id, -32601, `Method not found: ${m.method}`);
    }
  }

  /** What the Bot sent, for diagnosing the connection: never the token or the arguments. */
  const trace = (details: Record<string, unknown>) =>
    deps.db
      .insert(auditLog)
      .values({ action: 'grok_mcp', details })
      .catch(() => undefined);

  app.post('/integrations/grok/mcp', async c => {
    const token = deps.grok?.connectorToken;
    if (!token) return c.json({ ok: false, error: 'not_configured' }, 503);
    const auth = c.req.header('authorization');
    if (!sameSecret(auth, token)) {
      const why = !auth ? 'no Authorization header' : /^bearer\s+bearer\s/i.test(auth) ? '"Bearer" written twice' : !/^bearer\s/i.test(auth) ? 'not a Bearer header' : 'wrong token';
      await trace({ refused: why, accept: c.req.header('accept') ?? null, agent: c.req.header('user-agent')?.slice(0, 120) ?? null });
      c.header('WWW-Authenticate', 'Bearer');
      return c.json({ ok: false, error: 'unauthorized' }, 401);
    }
    const limit = await deps.limiter.hit('grok-mcp', 120, 3600);
    if (!limit.allowed) return c.json(err(null, -32000, 'Rate limited'), 429);
    const raw = await c.req.text();
    if (raw.length > MAX_BODY) return c.json(err(null, -32600, 'Request too large'), 413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json(err(null, -32700, 'Parse error'), 400);
    }
    const batch = Array.isArray(body);
    const messages = (batch ? body : [body]) as Rpc[];
    if (!messages.length || messages.length > 10) return c.json(err(null, -32600, 'Invalid request'), 400);
    await trace({
      methods: messages.map(m => (m && typeof m === 'object' ? String(m.method ?? '?') : '?')),
      tool: messages.find(m => m?.method === 'tools/call')?.params?.name ?? null,
      protocol: messages.find(m => m?.method === 'initialize')?.params?.protocolVersion ?? c.req.header('mcp-protocol-version') ?? null,
      client: (messages.find(m => m?.method === 'initialize')?.params?.clientInfo as { name?: string } | undefined)?.name ?? null,
      accept: c.req.header('accept') ?? null,
      session: Boolean(c.req.header('mcp-session-id'))
    });
    const replies = [];
    for (const m of messages) {
      const r = await handle(m && typeof m === 'object' ? m : {});
      if (r) replies.push(r);
    }
    if (!replies.length) return c.body(null, 202); // notifications only
    return c.json(batch ? replies : replies[0]);
  });

  // No server-initiated stream: this server only answers requests.
  app.on(['GET', 'DELETE'], '/integrations/grok/mcp', async c => {
    if (deps.grok?.connectorToken && sameSecret(c.req.header('authorization'), deps.grok.connectorToken)) {
      await trace({ methods: [c.req.method], accept: c.req.header('accept') ?? null });
    }
    return c.json({ ok: false, error: 'method_not_allowed' }, 405);
  });

  app.on(['GET', 'POST'], '/cron/grok', async c => {
    if (!deps.cronSecret) return c.json({ ok: false, error: 'cron_not_configured' }, 503);
    if (!sameSecret(c.req.header('authorization'), deps.cronSecret)) return c.json({ ok: false, error: 'unauthorized' }, 401);
    return c.json({ ok: true, ...(await triggerGrokBot(deps)) });
  });

  // Gold's price, fetched a few minutes before /cron/grok (Twelve Data: 8 symbols a minute)
  app.on(['GET', 'POST'], '/cron/grok-gold', async c => {
    if (!deps.cronSecret) return c.json({ ok: false, error: 'cron_not_configured' }, 503);
    if (!sameSecret(c.req.header('authorization'), deps.cronSecret)) return c.json({ ok: false, error: 'unauthorized' }, 401);
    if (!deps.grok?.webhookUrl) return c.json({ ok: true, outcome: 'skipped', reason: 'webhook not configured' });
    return c.json({ ok: true, ...(await refreshGold(deps)) });
  });

  return app;
}


/**
 * One-click unsubscribe from signal emails (RFC 8058, required by Gmail and Yahoo for bulk mail).
 *
 *  GET  /email/unsubscribe?u=<userId>&t=<token>   page with a confirm button (link scanners
 *                                                  follow GETs, so GET never changes anything)
 *  POST /email/unsubscribe?u=<userId>&t=<token>   unsubscribes; used by the button and by the
 *                                                  mail client's one-click List-Unsubscribe-Post
 *
 * The token is an HMAC of the user id, so links can't be forged for other users and need no login.
 */
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { users } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { hmacHex, safeEqualHex } from '../lib/crypto.js';
import { esc } from './templates.js';

export const unsubscribeToken = (secret: string, userId: string) => hmacHex(secret, `unsubscribe:${userId}`).slice(0, 32);

export const unsubscribeUrl = (deps: Pick<Deps, 'secret' | 'appUrl'>, userId: string) =>
  `${deps.appUrl ?? ''}/api/v2/email/unsubscribe?u=${encodeURIComponent(userId)}&t=${unsubscribeToken(deps.secret, userId)}`;

const page = (body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
  `<title>Auralis AI email settings</title></head>` +
  `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem">${body}</body></html>`;

export function unsubscribeRoutes(deps: Deps) {
  const app = new Hono();

  const valid = (u: string | undefined, t: string | undefined) =>
    Boolean(u && t && /^[0-9a-f]{32}$/.test(t) && safeEqualHex(t, unsubscribeToken(deps.secret, u)));

  app.get('/email/unsubscribe', c => {
    const u = c.req.query('u');
    const t = c.req.query('t');
    if (!valid(u, t)) return c.html(page('<p>This link is not valid.</p>'), 400);
    return c.html(
      page(
        `<h1>Stop signal emails?</h1><p>You will still receive login codes and account emails.</p>` +
          `<form method="post" action="?u=${esc(encodeURIComponent(u!))}&amp;t=${esc(t)}">` +
          `<button type="submit">Unsubscribe</button></form>`
      )
    );
  });

  app.post('/email/unsubscribe', async c => {
    const u = c.req.query('u');
    const t = c.req.query('t');
    if (!valid(u, t)) return c.html(page('<p>This link is not valid.</p>'), 400);
    await deps.db.update(users).set({ signalEmails: false, updatedAt: deps.now() }).where(eq(users.id, u!));
    return c.html(page('<h1>Unsubscribed</h1><p>You will no longer receive signal emails.</p>'));
  });

  return app;
}

import type { Hono } from 'hono';
import { handle } from 'hono/vercel';
import { createApp } from '../../src/app.js';
import { depsFromEnv } from '../../src/env.js';

// Vercel Function entry for every /api/v2/* path. Existing /api/proxy (Apps Script) is untouched.
// Built on first request so a missing env var fails that request, not the deploy.
let app: Hono | undefined;
const handler = (req: Request) => {
  app ??= createApp(depsFromEnv()) as unknown as Hono;
  return handle(app)(req);
};

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;

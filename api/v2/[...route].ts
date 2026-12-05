import { handle } from 'hono/vercel';
import { app } from '../../src/app';

// Vercel Function entry for every /api/v2/* path. Existing /api/proxy (Apps Script) is untouched.
export const GET = handle(app);
export const POST = handle(app);
export const PUT = handle(app);
export const PATCH = handle(app);
export const DELETE = handle(app);
export const OPTIONS = handle(app);

// Vercel build step: copy ONLY the public website into public/, which vercel.json serves.
// Without it Vercel serves the whole repo root, including src/ (API code, signal strategy),
// scripts/ and drizzle/. API functions in api/ are built by Vercel separately.
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';

const out = 'public';
rmSync(out, { recursive: true, force: true });
const pages = readdirSync('.').filter(f => f.endsWith('.html'));
for (const f of pages) cpSync(f, `${out}/${f}`);
if (existsSync('assets')) cpSync('assets', `${out}/assets`, { recursive: true, filter: src => !src.endsWith('.DS_Store') });
console.log(`public/: ${pages.length} pages + assets/`);

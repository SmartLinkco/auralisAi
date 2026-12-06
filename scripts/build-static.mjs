// Vercel build step: copy ONLY the public website into public/, which vercel.json serves.
// Without it Vercel serves the whole repo root, including src/ (API code, signal strategy),
// scripts/ and drizzle/. API functions in api/ are built by Vercel separately.
import { cpSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';

const out = 'public';
rmSync(out, { recursive: true, force: true });
const pages = readdirSync('.').filter(f => f.endsWith('.html'));

// Legal pages carry [TO FILL: ...] markers for facts only the owner can give (name, contact,
// address). Previews may show them; production must not.
const unfilled = pages.filter(f => readFileSync(f, 'utf8').includes('[TO FILL'));
if (unfilled.length && process.env.VERCEL_ENV === 'production') {
  console.error(`Refusing to publish to production: [TO FILL] markers remain in ${unfilled.join(', ')}`);
  process.exit(1);
}
if (unfilled.length) console.warn(`warning: [TO FILL] markers in ${unfilled.join(', ')}`);
for (const f of pages) cpSync(f, `${out}/${f}`);
if (existsSync('assets')) cpSync('assets', `${out}/assets`, { recursive: true, filter: src => !src.endsWith('.DS_Store') });
console.log(`public/: ${pages.length} pages + assets/`);

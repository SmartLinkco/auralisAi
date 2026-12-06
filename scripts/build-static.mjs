// Vercel build step: publish ONLY the website into public/, which vercel.json serves.
// The site is the Next.js static export in web/out (built first by `npm run build --prefix web`).
// Without this Vercel would serve the repo root, including src/ (API code, signal strategy),
// scripts/ and drizzle/. API functions in api/ are built by Vercel separately.
import { cpSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const src = 'web/out';
const out = 'public';
if (!existsSync(join(src, 'index.html'))) {
  console.error(`${src}/index.html missing: run "npm run build --prefix web" first`);
  process.exit(1);
}
const pages = readdirSync(src).filter(f => f.endsWith('.html'));

// Legal text may carry [TO FILL: ...] markers for facts only the owner can give. Previews may
// show them; production must not.
const unfilled = pages.filter(f => readFileSync(join(src, f), 'utf8').includes('[TO FILL'));
if (unfilled.length && process.env.VERCEL_ENV === 'production') {
  console.error(`Refusing to publish to production: [TO FILL] markers remain in ${unfilled.join(', ')}`);
  process.exit(1);
}
if (unfilled.length) console.warn(`warning: [TO FILL] markers in ${unfilled.join(', ')}`);

rmSync(out, { recursive: true, force: true });
cpSync(src, out, { recursive: true, filter: p => !p.endsWith('.DS_Store') });
console.log(`public/: ${pages.length} pages from ${src}`);

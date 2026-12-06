/**
 * The website (Next.js static export in web/). These read the sources, so they run without a
 * build; CI builds the site separately.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLANS } from '../../src/billing/plans.js';

const read = (f: string) => readFileSync(f, 'utf8');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const sources = [...walk('web/app'), ...walk('web/components'), ...walk('web/lib'), ...walk('web/content')].filter(f =>
  /\.(tsx?|html)$/.test(f)
);
const routes = new Set(
  walk('web/app')
    .filter(f => f.endsWith('page.tsx'))
    .map(f => '/' + f.replace(/^web\/app\/?/, '').replace(/\/?page\.tsx$/, ''))
    .map(r => (r === '/' ? '/' : r.replace(/\/$/, '')))
);

describe('website', () => {
  it('has every page the old site had, so existing links keep working', () => {
    for (const r of ['/', '/pricing', '/login', '/signup', '/dashboard', '/how-to-trade', '/enterprise', '/terms', '/privacy', '/risk-disclaimer']) {
      expect(routes, r).toContain(r);
    }
  });

  it('links only to pages that exist', () => {
    for (const f of sources) {
      const links = [...read(f).matchAll(/href[=:]\s*[{]?[`'"](\/[a-z0-9\-/]*)/g)].map(m => m[1]!.replace(/\/$/, '') || '/');
      for (const l of links) {
        if (l.startsWith('/api/') || /\.(png|svg|jpg|xml|txt)$/.test(l)) continue;
        expect(routes, `${f} -> ${l}`).toContain(l);
      }
    }
  });

  it('keeps the legal wording in line with the product', () => {
    expect(read('web/content/risk-disclaimer.html')).toContain('never show a score above 95%');
    expect(read('web/content/privacy.html')).toContain('auralis_session');
    expect(read('web/content/terms.html')).toMatch(/first trade signal of each day \(UTC\)/);
    for (const f of ['terms', 'privacy', 'risk-disclaimer']) expect(read(`web/content/${f}.html`), f).not.toContain('[TO FILL');
  });

  it('shows the prices the server charges', () => {
    const fmt = read('web/lib/format.ts');
    const [, monthly, annual] = fmt.match(/PRICE = \{ monthly: ([\d.]+), annual: ([\d.]+) \}/)!;
    expect(Math.round(Number(monthly) * 100)).toBe(PLANS.monthly.amountMinor);
    expect(Math.round(Number(annual) * 100)).toBe(PLANS.annual.amountMinor);
  });

  it('never decides payment in the browser or uses the old clients', () => {
    for (const f of sources) {
      expect(read(f), f).not.toMatch(/js\.paystack\.co|PaystackPop|\/api\/proxy|sessionToken: token/);
    }
  });

  it('claims no proof the business does not have', () => {
    for (const f of sources) {
      expect(read(f), f).not.toMatch(/trusted by|hundreds of traders|thousands of traders|\d+\+ (active )?subscribers|win rate of/i);
    }
  });

  it('routes every /api/v2 path to the one API function and serves the built site', () => {
    const v = JSON.parse(read('vercel.json'));
    // A [...route] filename only matches one segment outside Next.js: /auth/signup was a 404.
    expect(v.rewrites).toContainEqual({ source: '/api/v2/:path*', destination: '/api/v2' });
    for (const f of Object.keys(v.functions)) expect(existsSync(f), f).toBe(true);
    expect(v.cleanUrls).toBe(true); // /dashboard.html (emails, SMS, Paystack return) -> /dashboard
    expect(v.buildCommand).toContain('npm run build --prefix web');
    expect(read('web/next.config.ts')).toContain("output: 'export'");
  });
});

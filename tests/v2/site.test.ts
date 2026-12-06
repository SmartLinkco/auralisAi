import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PLANS } from '../../src/billing/plans.js';

const pages = readdirSync('.').filter(f => f.endsWith('.html'));
const html = (f: string) => readFileSync(f, 'utf8');

describe('static site', () => {
  it('has the three legal pages, linked to each other', () => {
    for (const f of ['terms.html', 'privacy.html', 'risk-disclaimer.html']) {
      expect(pages).toContain(f);
      for (const other of ['terms.html', 'privacy.html', 'risk-disclaimer.html']) expect(html(f)).toContain(`href="${other}"`);
    }
  });

  it('has no footer legal link pointing nowhere', () => {
    for (const f of pages) {
      expect(html(f), f).not.toMatch(/<a href="#"[^>]*>(Privacy|Terms|Risk Disclaimer)/);
    }
  });

  it('links only to local files that exist', () => {
    for (const f of pages) {
      const links = [...html(f).matchAll(/(?:href|src)="([^"#?]+)/g)].map(m => m[1]!).filter(l => !/^(https?:|mailto:|tel:|data:|javascript:)/.test(l));
      for (const l of links) expect(existsSync(l), `${f} -> ${l}`).toBe(true);
    }
  });

  it('keeps the legal wording in line with the product', () => {
    expect(html('risk-disclaimer.html')).toContain('never show a score above 95%');
    expect(html('privacy.html')).toContain('auralis_session');
    expect(html('terms.html')).toMatch(/first trade signal of each day \(UTC\)/);
  });

  it('shows the prices the server charges', () => {
    const js = html('assets/js/main.js');
    const monthly = Number(js.match(/premiumPriceGHS:\s*([\d.]+)/)![1]);
    const annual = Number(js.match(/premiumAnnualGHS:\s*([\d.]+)/)![1]);
    expect(Math.round(monthly * 100)).toBe(PLANS.monthly.amountMinor);
    expect(Math.round(annual * 100)).toBe(PLANS.annual.amountMinor);
    expect(html('pricing.html')).toContain(`id="premiumPrice">${monthly}<`);
  });

  it('no longer uses the old Apps Script client or the Paystack popup', () => {
    for (const f of [...pages, 'assets/js/main.js', 'assets/js/dashboard.js', 'assets/js/pricing.js']) {
      expect(html(f), f).not.toMatch(/js\.paystack\.co|PaystackPop|\/api\/proxy|sessionToken: token/);
    }
  });

  it('routes every /api/v2 path, at any depth, to the one API function', () => {
    const v = JSON.parse(html('vercel.json'));
    // A [...route] filename only matches one segment outside Next.js: /auth/signup was a 404.
    expect(v.rewrites).toContainEqual({ source: '/api/v2/:path*', destination: '/api/v2' });
    for (const f of Object.keys(v.functions)) expect(existsSync(f), f).toBe(true);
    expect(existsSync('api/v2/index.ts')).toBe(true);
  });
});

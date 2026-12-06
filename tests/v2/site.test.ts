import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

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
});

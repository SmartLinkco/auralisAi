import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Link from 'next/link';
import { Page } from './chrome';
import s from './legal.module.css';

const PAGES = [
  { slug: 'terms', title: 'Terms of Service' },
  { slug: 'privacy', title: 'Privacy Policy' },
  { slug: 'risk-disclaimer', title: 'Risk Disclaimer' }
] as const;

export type LegalSlug = (typeof PAGES)[number]['slug'];

/** Legal text lives in web/content/<slug>.html (written by us, read at build time). */
export function LegalPage({ slug }: { slug: LegalSlug }) {
  const page = PAGES.find(p => p.slug === slug)!;
  const html = readFileSync(join(process.cwd(), 'content', `${slug}.html`), 'utf8');
  return (
    <Page>
      <div className={`wrap ${s.layout}`}>
        <nav className={s.nav} aria-label="Legal pages">
          {PAGES.map(p => (
            <Link key={p.slug} href={`/${p.slug}`} aria-current={p.slug === slug ? 'page' : undefined}>
              {p.title}
            </Link>
          ))}
        </nav>
        <article className={s.article}>
          <h1>{page.title}</h1>
          <p className={s.updated}>Last updated 6 December 2026</p>
          <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />
        </article>
      </div>
    </Page>
  );
}

export const legalTitle = (slug: LegalSlug) => PAGES.find(p => p.slug === slug)!.title;

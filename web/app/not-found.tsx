import Link from 'next/link';
import { Page } from '@/components/chrome';

export default function NotFound() {
  return (
    <Page>
      <section className="wrap page-head" style={{ minHeight: '50vh' }}>
        <h1>This page doesn&rsquo;t exist.</h1>
        <p className="lede">The link may be old, or the address mistyped.</p>
        <div style={{ display: 'flex', gap: 12, marginTop: 32, flexWrap: 'wrap' }}>
          <Link className="btn btn-primary btn-lg" href="/">
            Go to the home page
          </Link>
          <Link className="btn btn-secondary btn-lg" href="/dashboard">
            Open your dashboard
          </Link>
        </div>
      </section>
    </Page>
  );
}

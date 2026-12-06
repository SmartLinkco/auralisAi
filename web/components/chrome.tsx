'use client';

import { Menu, Moon, Sun, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useKnownUser } from '@/lib/session';

const NAV = [
  { href: '/#signals', label: 'Signals' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/how-to-trade', label: 'How to trade' },
  { href: '/enterprise', label: 'Enterprise' }
];

export function ThemeToggle() {
  const [theme, setTheme] = useState<'light' | 'dark' | null>(null);
  useEffect(() => setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'), []);
  const flip = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    const root = document.documentElement;
    root.classList.add('theme-switching');
    root.dataset.theme = next;
    try {
      localStorage.setItem('theme', next);
    } catch {
      /* private mode */
    }
    setTheme(next);
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
  };
  return (
    <button
      type="button"
      className="icon-btn"
      onClick={flip}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
    >
      {theme === 'dark' ? <Sun size={18} strokeWidth={1.8} aria-hidden /> : <Moon size={18} strokeWidth={1.8} aria-hidden />}
    </button>
  );
}

export function SiteHeader() {
  const path = usePathname();
  const me = useKnownUser();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  useEffect(() => setOpen(false), [path]);

  const account = me ? (
    <Link className="btn btn-primary" href="/dashboard">
      Dashboard
    </Link>
  ) : (
    <>
      <Link className="btn btn-ghost hide-sm" href="/login">
        Log in
      </Link>
      <Link className="btn btn-primary hide-sm" href="/signup">
        Start free
      </Link>
    </>
  );

  return (
    <header className="site-header" data-scrolled={scrolled}>
      <div className="wrap">
        <Link className="brand" href="/" aria-label="Auralis AI home">
          <img src="/auralis.png" alt="" width={30} height={30} />
          Auralis AI
        </Link>
        <nav className="nav" aria-label="Main">
          {NAV.map(n => (
            <Link key={n.href} href={n.href} aria-current={path === n.href ? 'page' : undefined}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="header-actions">
          <ThemeToggle />
          {account}
          <button
            type="button"
            className="icon-btn menu-btn"
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen(o => !o)}
          >
            {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}
          </button>
        </div>
      </div>
      <nav id="mobile-nav" className="mobile-nav" data-open={open} aria-label="Main">
        {NAV.map(n => (
          <Link key={n.href} href={n.href}>
            {n.label}
          </Link>
        ))}
        {me ? null : (
          <>
            <Link href="/login">Log in</Link>
            <Link className="btn btn-primary btn-lg" href="/signup">
              Start free
            </Link>
          </>
        )}
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="footer-grid">
          <div>
            <Link className="brand" href="/">
              <img src="/auralis.png" alt="" width={30} height={30} />
              Auralis AI
            </Link>
            <p style={{ marginTop: 12, maxWidth: '32ch' }}>
              Forex signals from real prices, checked before they are sent. Accra, Ghana.
            </p>
          </div>
          <div>
            <h2>Product</h2>
            <ul>
              <li><Link href="/pricing">Pricing</Link></li>
              <li><Link href="/how-to-trade">How to trade a signal</Link></li>
              <li><Link href="/dashboard">Dashboard</Link></li>
            </ul>
          </div>
          <div>
            <h2>Company</h2>
            <ul>
              <li><Link href="/enterprise">Enterprise</Link></li>
              <li><a href="mailto:support@thetradinghouracademy.live">Email support</a></li>
            </ul>
          </div>
          <div>
            <h2>Legal</h2>
            <ul>
              <li><Link href="/terms">Terms</Link></li>
              <li><Link href="/privacy">Privacy</Link></li>
              <li><Link href="/risk-disclaimer">Risk disclaimer</Link></li>
            </ul>
          </div>
        </div>
        <p className="footer-risk">
          Trading forex carries a high level of risk and may not be suitable for everyone. Signals are information, not
          financial advice; past results do not guarantee future results. Only trade money you can afford to lose.{' '}
          <Link href="/risk-disclaimer">Read the risk disclaimer</Link>. © {new Date().getFullYear()} Auralis AI.
        </p>
      </div>
    </footer>
  );
}

export function Page({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main id="main">{children}</main>
      <SiteFooter />
    </>
  );
}

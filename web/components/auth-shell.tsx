import Link from 'next/link';
import { ThemeToggle } from './chrome';
import { EXAMPLES } from '@/lib/examples';
import { SmsCard } from './product';
import s from './auth.module.css';

/** Sign-up and log-in: the form on the left, the colour field with the SMS on the right. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={s.shell}>
      <div className={s.formSide}>
        <div className={s.top}>
          <Link className="brand" href="/">
            <img src="/auralis.png" alt="" width={30} height={30} />
            Auralis AI
          </Link>
          <ThemeToggle />
        </div>
        <main id="main" className={s.form}>
          {children}
        </main>
        <p className={s.legal}>
          <Link href="/terms">Terms</Link> · <Link href="/privacy">Privacy</Link> ·{' '}
          <Link href="/risk-disclaimer">Risk disclaimer</Link>
        </p>
      </div>
      <div className={s.art} aria-hidden>
        <div className={s.artInner}>
          <p className={s.artLine}>Signals land like this, the moment they pass every check.</p>
          <SmsCard x={EXAMPLES[0]!} className={s.artSms} />
          <SmsCard x={EXAMPLES[1]!} className={s.artSms2} />
        </div>
      </div>
    </div>
  );
}

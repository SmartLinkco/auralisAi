'use client';

import { ArrowRight, Check, ExternalLink, Minus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Page } from '@/components/chrome';
import { PRICE, ghs } from '@/lib/format';
import { useKnownUser } from '@/lib/session';
import s from './pricing.module.css';

const FAQ = [
  {
    q: 'How do I pay?',
    a: 'Through Paystack, in Ghana cedis. Mobile money (MTN, Telecel and AT) is one payment for 30 or 365 days. A card subscription renews automatically.'
  },
  {
    q: 'Can I cancel?',
    a: "Mobile money payments don't renew, so there is nothing to cancel: Premium ends after the period you paid for, and you can extend it any time. Card subscriptions renew until you cancel in your dashboard; you keep Premium until the end of the period you've paid for."
  },
  {
    q: "What's the difference between Free and Premium signals?",
    a: "Free members get the first signal of each day (UTC), by email. Premium members get every signal as soon as it's found, by email and SMS. A signal is published only when a setup passes every check, so some days have several and some have none."
  },
  {
    q: 'How do I know how signals turn out?',
    a: 'Each signal is followed against real market prices after it is sent. When the price reaches the stop loss or take profit, the result and the pips are recorded and shown in your dashboard history. A signal still open after five days is marked expired, and one whose entry price isn\u2019t reached within 24 trading hours is marked not filled, so it counts as neither a win nor a loss.'
  },
  {
    q: 'What does the confidence score mean?',
    a: "How strongly the setup is confirmed by the checks. It isn't a win rate or a promise, and it is never shown above 95%."
  },
  {
    q: 'Do you guarantee profits?',
    a: 'No. Forex trading carries real risk and past results do not guarantee future results. Signals are information to support your own decisions; you trade at your own risk.'
  }
];

type Cell = boolean | string;
const COMPARE: Array<[string, Cell, Cell]> = [
  ['Trade signals', 'First of each day', 'Every signal'],
  ['Trading tips', true, true],
  ['Email delivery', true, true],
  ['SMS delivery', false, true],
  ['Entry, stop loss, take profit, confidence', true, true],
  ['Dashboard and history with outcomes', 'Your signals', 'Every signal'],
  ['Support by email', true, true]
];

const cell = (v: Cell) =>
  v === true ? (
    <Check size={18} aria-label="Included" className={s.yes} />
  ) : v === false ? (
    <Minus size={18} aria-label="Not included" className={s.no} />
  ) : (
    v
  );

export default function PricingPage() {
  const [billing, setBilling] = useState<'monthly' | 'annual'>('monthly');
  const me = useKnownUser();
  const premiumHref = me ? `/dashboard?upgrade=${billing}` : `/signup?plan=premium&billing=${billing}`;

  return (
    <Page>
      <section className={`wrap ${s.head}`}>
        <h1>Simple pricing, in cedis.</h1>
        <p className="lede">Start free. Upgrade when you want every signal, by SMS and email.</p>
        <div className={s.toggle} role="radiogroup" aria-label="Billing period">
          {(['monthly', 'annual'] as const).map(b => (
            <button key={b} type="button" role="radio" aria-checked={billing === b} onClick={() => setBilling(b)}>
              {b === 'monthly' ? 'Monthly' : 'Annual'}
              {b === 'annual' ? <span className={s.save}>Save 20%</span> : null}
            </button>
          ))}
        </div>
      </section>

      <section className={`wrap ${s.stage}`}>
        <div className={s.field} aria-hidden />
        <div className={s.plans}>
          <article className={s.plan}>
            <h2>Free</h2>
            <p className={s.price}>
              <span className="price-num">GHS 0</span>
            </p>
            <p className={s.for}>To see how signals work before you pay.</p>
            <Link className="btn btn-secondary btn-lg btn-block" href={me ? '/dashboard' : '/signup'}>
              {me ? 'Go to dashboard' : 'Start free'}
            </Link>
            <ul>
              <li><Check size={16} aria-hidden /> First signal of each day, by email</li>
              <li><Check size={16} aria-hidden /> Trading tips</li>
              <li><Check size={16} aria-hidden /> Dashboard with your signals</li>
            </ul>
          </article>

          <article className={`${s.plan} ${s.premium}`}>
            <h2>Premium</h2>
            <p className={s.price}>
              <span className="price-num">GHS {ghs(PRICE[billing])}</span>
              <span className={s.per}>{billing === 'annual' ? '/ year' : '/ month'}</span>
            </p>
            <p className={s.for}>
              {billing === 'annual' ? `GHS ${ghs(PRICE.annual / 12)} a month, paid once a year.` : 'Every signal, the moment it passes the checks.'}
            </p>
            <Link className="btn btn-primary btn-lg btn-block" href={premiumHref}>
              Get Premium <ArrowRight size={17} aria-hidden />
            </Link>
            <ul>
              <li><Check size={16} aria-hidden /> Every signal, as soon as it&rsquo;s found</li>
              <li><Check size={16} aria-hidden /> SMS and email</li>
              <li><Check size={16} aria-hidden /> Full history with outcomes</li>
              <li><Check size={16} aria-hidden /> Mobile money or card</li>
            </ul>
          </article>

          <article className={s.plan}>
            <h2>Enterprise</h2>
            <p className={s.price}>
              <span>Let&rsquo;s talk</span>
            </p>
            <p className={s.for}>For brokers, prop firms and trading educators.</p>
            <Link className="btn btn-secondary btn-lg btn-block" href="/enterprise#contact">
              Contact us
            </Link>
            <ul>
              <li><Check size={16} aria-hidden /> Signals for your clients, under your brand</li>
              <li><Check size={16} aria-hidden /> Delivery set up with you</li>
              <li><Check size={16} aria-hidden /> A direct contact</li>
            </ul>
          </article>
        </div>
      </section>

      <section className={`wrap ${s.section}`}>
        <h2 className={s.h2}>Free and Premium, side by side</h2>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Feature</span>
                </th>
                <th scope="col">Free</th>
                <th scope="col">Premium</th>
              </tr>
            </thead>
            <tbody>
              {COMPARE.map(([name, free, prem]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>{cell(free)}</td>
                  <td>{cell(prem)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={`wrap ${s.section} ${s.faqWrap}`}>
        <h2 className={s.h2}>Questions</h2>
        <div className={s.faq}>
          {FAQ.map(f => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className={`wrap ${s.section}`}>
        <div className={s.broker}>
          <p>
            <strong>No trading account yet?</strong> Signals are placed at your own broker. We recommend Exness, with a free
            demo account to practise on. <span className="muted">We may earn a commission through this link.</span>
          </p>
          <a className="btn btn-secondary" href="https://one.exnessonelink.com/a/vm3i9ej567" target="_blank" rel="noopener sponsored">
            Open an Exness account <ExternalLink size={15} aria-hidden />
          </a>
        </div>
      </section>
    </Page>
  );
}

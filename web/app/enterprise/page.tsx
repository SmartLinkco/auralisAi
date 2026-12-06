'use client';

import { ArrowRight, Building2, GraduationCap, LineChart } from 'lucide-react';
import { useState } from 'react';
import { Page } from '@/components/chrome';
import { Spinner } from '@/components/dialog';
import { api } from '@/lib/api';
import { validEmail } from '@/lib/format';
import s from './enterprise.module.css';

const USES = [
  {
    icon: <Building2 size={22} strokeWidth={1.7} aria-hidden />,
    title: 'Brokers',
    text: 'Give your clients checked signals with clear entry, stop loss and take profit, as a reason to trade with you.'
  },
  {
    icon: <LineChart size={22} strokeWidth={1.7} aria-hidden />,
    title: 'Prop firms',
    text: 'Hand your funded traders a second opinion on the eight major pairs, with every outcome recorded from real prices.'
  },
  {
    icon: <GraduationCap size={22} strokeWidth={1.7} aria-hidden />,
    title: 'Trading educators',
    text: 'Teach with live, real signals: why each setup was taken, the levels, and how it turned out.'
  }
];

const TYPES = ['Forex broker', 'Prop trading firm', 'Trading education', 'Trading platform or tech', 'Other'];
const SIZES = ['1–100', '100–500', '500–1,000', '1,000–5,000', '5,000+'];

export default function EnterprisePage() {
  const [f, setF] = useState({ name: '', email: '', company: '', phone: '', type: '', users: '', message: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle');
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF(v => ({ ...v, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!f.name.trim()) errs.name = 'Enter your name.';
    if (!validEmail(f.email)) errs.email = 'Enter a valid work email.';
    if (!f.company.trim()) errs.company = 'Enter your company name.';
    if (!f.type) errs.type = 'Choose your business type.';
    if (!f.message.trim()) errs.message = 'Tell us a little about what you need.';
    setErrors(errs);
    setError('');
    if (Object.keys(errs).length) return;
    setState('busy');
    const r = await api.enterprise(f);
    if (!r.ok) {
      setState('idle');
      return setError(r.status === 503 ? 'The form is unavailable right now. Email support@thetradinghouracademy.live instead.' : r.message);
    }
    setState('sent');
  };

  const err = (k: string) =>
    errors[k] ? (
      <span id={`${k}-err`} className="hint" style={{ color: 'var(--sell)' }}>
        {errors[k]}
      </span>
    ) : null;
  const aria = (k: string) => ({ 'aria-invalid': Boolean(errors[k]), 'aria-describedby': errors[k] ? `${k}-err` : undefined });

  return (
    <Page>
      <header className={`wrap page-head ${s.head}`}>
        <h1>Auralis signals, for your business.</h1>
        <p className="lede">
          For brokers, prop firms and trading educators who want checked forex signals for their clients, students or traders.
          Tell us what you need and we&rsquo;ll set it up with you.
        </p>
        <a className="btn btn-primary btn-lg" href="#contact">
          Talk to us <ArrowRight size={17} aria-hidden />
        </a>
      </header>

      <section className={`wrap ${s.uses}`} aria-label="Who it's for">
        {USES.map(u => (
          <div key={u.title} className={s.use}>
            {u.icon}
            <h2>{u.title}</h2>
            <p>{u.text}</p>
          </div>
        ))}
      </section>

      <section className={`wrap ${s.section} ${s.split}`}>
        <div>
          <h2>What you get today</h2>
          <ul className={s.list}>
            <li>Every signal on eight major pairs, found hourly from real prices and checked by fixed rules</li>
            <li>Entry, stop loss, take profit, risk : reward and confidence on each</li>
            <li>Outcomes recorded from real prices: take profit hit, stop loss hit or expired, with pips</li>
            <li>Delivery by email and SMS, set up with you for your people</li>
          </ul>
        </div>
        <div>
          <h2>In development</h2>
          <ul className={s.list}>
            <li>An API for signals and outcomes, with keys and rate limits per partner</li>
            <li>Signed webhooks that push each new signal and result to your systems</li>
          </ul>
          <p className="muted" style={{ marginTop: 12 }}>
            Talk to us early if you need these: partners shape what comes first.
          </p>
        </div>
      </section>

      <section id="contact" className={`wrap ${s.section} ${s.contact}`}>
        <div className={s.field} aria-hidden />
        <div className={s.formCard}>
          {state === 'sent' ? (
            <div className={s.sent} role="status">
              <h2>Thanks, we&rsquo;ve got it.</h2>
              <p className="muted">We&rsquo;ll reply to {f.email}.</p>
            </div>
          ) : (
            <form onSubmit={submit} noValidate>
              <h2>Tell us about your business</h2>
              <div className={s.grid}>
                <div className="field">
                  <label htmlFor="e-name">Full name</label>
                  <input id="e-name" className="input" autoComplete="name" value={f.name} onChange={set('name')} {...aria('name')} />
                  {err('name')}
                </div>
                <div className="field">
                  <label htmlFor="e-email">Work email</label>
                  <input id="e-email" className="input" type="email" autoComplete="email" value={f.email} onChange={set('email')} {...aria('email')} />
                  {err('email')}
                </div>
                <div className="field">
                  <label htmlFor="e-company">Company</label>
                  <input id="e-company" className="input" autoComplete="organization" value={f.company} onChange={set('company')} {...aria('company')} />
                  {err('company')}
                </div>
                <div className="field">
                  <label htmlFor="e-phone">Phone (optional)</label>
                  <input id="e-phone" className="input" type="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} />
                </div>
                <div className="field">
                  <label htmlFor="e-type">Business type</label>
                  <select id="e-type" className="input" value={f.type} onChange={set('type')} {...aria('type')}>
                    <option value="">Choose…</option>
                    {TYPES.map(t => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                  {err('type')}
                </div>
                <div className="field">
                  <label htmlFor="e-users">People who&rsquo;d receive signals (optional)</label>
                  <select id="e-users" className="input" value={f.users} onChange={set('users')}>
                    <option value="">Choose…</option>
                    {SIZES.map(t => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field">
                <label htmlFor="e-msg">What do you need?</label>
                <textarea id="e-msg" className="input" maxLength={3000} value={f.message} onChange={set('message')} {...aria('message')} />
                {err('message')}
              </div>
              {error ? (
                <p className="form-error" role="alert">
                  {error}
                </p>
              ) : null}
              <button className="btn btn-primary btn-lg" disabled={state === 'busy'}>
                {state === 'busy' ? <Spinner /> : null} Send
              </button>
            </form>
          )}
        </div>
      </section>
    </Page>
  );
}

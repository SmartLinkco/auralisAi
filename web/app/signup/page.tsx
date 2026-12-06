'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { PaymentMethod, Spinner } from '@/components/dialog';
import { api, type Billing, type PayMethod } from '@/lib/api';
import { PRICE, ghs, validEmail, validPhone } from '@/lib/format';
import { cachedMe } from '@/lib/session';

/**
 * Create an account. ?plan=premium&billing=monthly|annual continues to Paystack after the
 * emailed code; Premium is granted only when Paystack confirms the payment.
 */
export default function SignupPage() {
  const [premium, setPremium] = useState(false);
  const [billing, setBilling] = useState<Billing>('monthly');
  const [method, setMethod] = useState<PayMethod>('mobile_money');
  const [form, setForm] = useState({ email: '', name: '', phone: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const isPremium = p.get('plan') === 'premium';
    const b: Billing = p.get('billing') === 'annual' ? 'annual' : 'monthly';
    setPremium(isPremium);
    setBilling(b);
    if (cachedMe()) window.location.href = isPremium ? `/dashboard?upgrade=${b}` : '/dashboard';
  }, []);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!validEmail(form.email)) errs.email = 'Enter a valid email address.';
    if (!form.name.trim()) errs.name = 'Enter your name.';
    if ((premium || form.phone.trim()) && !validPhone(form.phone)) {
      errs.phone = premium ? 'Premium signals come by SMS: enter a mobile number, e.g. 024 123 4567.' : 'Enter a valid mobile number, e.g. 024 123 4567.';
    }
    setErrors(errs);
    setError('');
    if (Object.keys(errs).length) return;
    setBusy(true);
    const r = await api.signup(form.email.trim(), form.name.trim(), form.phone.trim() || undefined);
    if (!r.ok) {
      setBusy(false);
      return setError(r.message);
    }
    const q = new URLSearchParams({ email: form.email.trim(), sent: '1' });
    if (premium) q.set('next', `premium-${billing}-${method}`);
    window.location.href = `/login?${q}`;
  };

  const field = (k: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement>, hint?: string) => (
    <div className="field">
      <label htmlFor={k}>{label}</label>
      <input
        id={k}
        className="input"
        value={form[k]}
        onChange={set(k)}
        aria-invalid={Boolean(errors[k])}
        aria-describedby={errors[k] ? `${k}-err` : hint ? `${k}-hint` : undefined}
        {...props}
      />
      {errors[k] ? (
        <span id={`${k}-err`} className="hint" style={{ color: 'var(--sell)' }}>
          {errors[k]}
        </span>
      ) : hint ? (
        <span id={`${k}-hint`} className="hint">
          {hint}
        </span>
      ) : null}
    </div>
  );

  return (
    <AuthShell>
      <div>
        <h1>{premium ? 'Get Premium' : 'Create your free account'}</h1>
        <p className="muted" style={{ marginTop: 8 }}>
          {premium
            ? `Every signal by SMS and email. GHS ${ghs(PRICE[billing])} ${billing === 'annual' ? 'a year' : 'a month'}.`
            : 'The first signal of each day by email, plus trading tips. No card needed.'}
        </p>
      </div>
      <form onSubmit={submit} noValidate>
        {field('email', 'Email', { type: 'email', autoComplete: 'email', inputMode: 'email', placeholder: 'you@example.com' }, 'Already have an account? Use the same email and we’ll send you a login code.')}
        {field('name', 'Full name', { autoComplete: 'name', placeholder: 'Your name' })}
        {field(
          'phone',
          premium ? 'Mobile number (for SMS signals)' : 'Mobile number (optional)',
          { type: 'tel', autoComplete: 'tel', inputMode: 'tel', placeholder: '024 123 4567' },
          'Ghana mobile numbers only for now.'
        )}
        {premium ? (
          <>
            <fieldset className="choices">
              <legend>Billing</legend>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {(['monthly', 'annual'] as const).map(b => (
                  <label key={b} className="choice">
                    <input type="radio" name="billing" checked={billing === b} onChange={() => setBilling(b)} />
                    <span>
                      <strong>{b === 'monthly' ? 'Monthly' : 'Annual'}</strong>
                      <span>
                        <span className="num">GHS {ghs(PRICE[b])}</span>
                        {b === 'annual' ? ' · save 20%' : ''}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <PaymentMethod name="method" billing={billing} value={method} onChange={setMethod} />
          </>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
          {busy ? <Spinner /> : null} {premium ? 'Continue' : 'Create free account'}
        </button>
        <p className="hint" style={{ fontSize: '0.8125rem' }}>
          By continuing you agree to our <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>, and
          accept the <Link href="/risk-disclaimer">Risk Disclaimer</Link>.
          {premium ? ' Next: we email you a code, then you pay securely with Paystack.' : ''}
        </p>
      </form>
      <p className="muted">
        Have an account? <Link href="/login">Log in</Link>
        {premium ? null : (
          <>
            {' '}
            · <Link href="/signup?plan=premium">Get Premium instead</Link>
          </>
        )}
      </p>
    </AuthShell>
  );
}

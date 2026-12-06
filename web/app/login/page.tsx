'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { Spinner } from '@/components/dialog';
import { api, startCheckout, type Billing, type PayMethod } from '@/lib/api';
import { validEmail } from '@/lib/format';
import { cachedMe, storeMe } from '@/lib/session';

/** ?next=premium-<monthly|annual>[-<card|mobile_money>] continues to payment after logging in. */
function readNext(): { billing: Billing; method: PayMethod } | null {
  const m = (new URLSearchParams(window.location.search).get('next') ?? '').match(
    /^premium-(monthly|annual)(?:-(card|mobile_money))?$/
  );
  return m ? { billing: m[1] as Billing, method: (m[2] as PayMethod) ?? 'mobile_money' } : null;
}

export default function LoginPage() {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [toPayment, setToPayment] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  const afterLogin = async () => {
    const next = readNext();
    if (!next) return void (window.location.href = '/dashboard');
    const err = await startCheckout(next.billing, next.method);
    if (err) {
      setBusy(false);
      setError(err);
    }
  };

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setToPayment(Boolean(readNext()));
    if (cachedMe()) {
      // Probably still logged in; the server confirms.
      void api.me().then(r => {
        if (r.ok) void afterLogin();
        else storeMe(null);
      });
      return;
    }
    const sent = p.get('email') ?? '';
    if (p.get('sent') === '1' && validEmail(sent)) {
      setEmail(sent);
      setStep('code');
      setNote(`We emailed a 6-digit code to ${sent}.`);
    } else if (sent) setEmail(sent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  const sendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError('');
    if (!validEmail(email)) return setError('Please enter a valid email address.');
    setBusy(true);
    const r = await api.requestCode(email.trim());
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setStep('code');
    setCode('');
    // The server never says whether an account exists for an email.
    setNote(`If an account exists for ${email.trim()}, we've emailed it a 6-digit code.`);
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code from the email.');
    setBusy(true);
    const r = await api.verifyCode(email.trim(), code);
    if (!r.ok) {
      setBusy(false);
      return setError(r.message);
    }
    const me = await api.me();
    if (me.ok) {
      const { ok: _ok, ...rest } = me;
      storeMe(rest);
    }
    await afterLogin();
  };

  return (
    <AuthShell>
      {step === 'email' ? (
        <>
          <div>
            <h1>Log in</h1>
            <p className="muted" style={{ marginTop: 8 }}>
              No password: we&rsquo;ll email you a one-time code.
            </p>
          </div>
          <form onSubmit={sendCode} noValidate>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                className="input"
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                value={email}
                onChange={e => setEmail(e.target.value)}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'login-error' : undefined}
                required
              />
            </div>
            {error ? (
              <p id="login-error" className="form-error" role="alert">
                {error}
              </p>
            ) : null}
            <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
              {busy ? <Spinner /> : null} Email me a code
            </button>
          </form>
          <p className="muted">
            New to Auralis AI? <Link href="/signup">Create a free account</Link>
          </p>
        </>
      ) : (
        <>
          <div>
            <h1>Check your email</h1>
            {note ? (
              <p className="muted" style={{ marginTop: 8 }} role="status">
                {note}
              </p>
            ) : null}
          </div>
          <form onSubmit={verify} noValidate>
            <div className="field">
              <label htmlFor="code">6-digit code</label>
              <input
                ref={codeRef}
                id="code"
                className="input num"
                style={{ fontSize: '1.5rem', letterSpacing: '0.3em', minHeight: 56 }}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'code-error' : 'code-hint'}
              />
              <span id="code-hint" className="hint">
                The code expires after 10 minutes.
              </span>
            </div>
            {error ? (
              <p id="code-error" className="form-error" role="alert">
                {error}
              </p>
            ) : null}
            <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
              {busy ? <Spinner /> : null} {toPayment ? 'Log in and continue to payment' : 'Log in'}
            </button>
          </form>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-ghost" onClick={() => void sendCode()} disabled={busy}>
              Send a new code
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setStep('email');
                setError('');
              }}
            >
              Use a different email
            </button>
          </div>
        </>
      )}
    </AuthShell>
  );
}

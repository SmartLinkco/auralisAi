'use client';

import Link from 'next/link';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { ThemeToggle } from '@/components/chrome';
import { Spinner } from '@/components/dialog';
import { adminApi } from '@/lib/admin';
import { validEmail } from '@/lib/format';
import s from '../admin.module.css';

type Step = 'checking' | 'email' | 'code' | 'enroll' | 'recovery' | 'totp';

/**
 * Admin login: email code, then the authenticator app. The first login sets the app up and shows
 * 10 recovery codes once. Nothing here decides access: the server does, on every request.
 */
export default function AdminLogin() {
  const [step, setStep] = useState<Step>('checking');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [enroll, setEnroll] = useState<{ secret: string; qr: string } | null>(null);
  const [recovery, setRecovery] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const go = (next: Step) => {
    setError('');
    setCode('');
    setStep(next);
  };

  useEffect(() => {
    void adminApi.me().then(r => {
      if (!r.ok) return go('email');
      if (r.stage === 'in') return void (window.location.href = '/admin');
      go(r.stage);
    });
  }, []);

  useEffect(() => {
    input.current?.focus();
  }, [step, useRecovery]);

  useEffect(() => {
    if (step !== 'enroll' || enroll) return;
    void adminApi.enrollStart().then(async r => {
      if (!r.ok) return setError(r.message);
      const qr = await QRCode.toDataURL(r.otpauth, { margin: 0, width: 296, errorCorrectionLevel: 'M' });
      setEnroll({ secret: r.secret, qr });
    });
  }, [step, enroll]);

  const run = async (fn: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const sendCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validEmail(email)) return setError('Please enter a valid email address.');
    void run(async () => {
      const r = await adminApi.requestCode(email.trim());
      if (!r.ok) return setError(r.message);
      go('code');
    });
  };

  const verifyEmail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code from the email.');
    void run(async () => {
      const r = await adminApi.verifyCode(email.trim(), code);
      if (!r.ok) return setError(r.message);
      go(r.next === 'enroll' ? 'enroll' : 'totp');
    });
  };

  const finishEnroll = (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code your app shows.');
    void run(async () => {
      const r = await adminApi.enrollFinish(code);
      if (!r.ok) return setError(r.message);
      setRecovery(r.recoveryCodes);
      go('recovery');
    });
  };

  const secondFactor = (e: React.FormEvent) => {
    e.preventDefault();
    const value = code.trim().toLowerCase();
    if (useRecovery ? !/^[a-z2-7]{4}-?[a-z2-7]{4}$/.test(value) : !/^\d{6}$/.test(value)) {
      return setError(useRecovery ? 'Recovery codes look like k3f9-2mxq.' : 'Enter the 6-digit code your app shows.');
    }
    void run(async () => {
      const r = await adminApi.totp(useRecovery ? { recoveryCode: value } : { code: value });
      if (!r.ok) {
        if (r.status === 401) return go('email');
        return setError(r.message);
      }
      window.location.href = '/admin';
    });
  };

  const download = () => {
    const blob = new Blob([`Auralis AI admin recovery codes for ${email || 'your account'}\nEach works once.\n\n${recovery.join('\n')}\n`], {
      type: 'text/plain'
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'auralis-admin-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const err = error ? (
    <p id="admin-error" className="form-error" role="alert">
      {error}
    </p>
  ) : null;

  const codeField = (label: string, hint?: string) => (
    <div className="field">
      <label htmlFor="code">{label}</label>
      <input
        ref={input}
        id="code"
        className="input"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        placeholder="123456"
        value={code}
        onChange={e => setCode(e.target.value.replace(/\D/g, ''))}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'admin-error' : hint ? 'code-hint' : undefined}
        style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.2em' }}
      />
      {hint ? (
        <span id="code-hint" className="hint">
          {hint}
        </span>
      ) : null}
    </div>
  );

  const progress = (done: number, total = 3) => (
    <div className={s.steps} aria-label={`Step ${done} of ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} data-done={i < done} />
      ))}
    </div>
  );

  return (
    <div className={s.authPage}>
      <div className={s.authTop}>
        <Link className="brand" href="/">
          <img src="/auralis.png" alt="" width={30} height={30} />
          Auralis AI<span className={s.tag}>Admin</span>
        </Link>
        <ThemeToggle />
      </div>

      <main id="main" className={s.authMain}>
        {step === 'checking' ? (
          <p className="muted" role="status">
            <Spinner /> Checking your session…
          </p>
        ) : null}

        {step === 'email' ? (
          <>
            {progress(0)}
            <div>
              <h1>Admin log in</h1>
              <p className="muted" style={{ marginTop: 8 }}>
                We&rsquo;ll email you a code, then ask for one from your authenticator app.
              </p>
            </div>
            <form onSubmit={sendCode} noValidate>
              <div className="field">
                <label htmlFor="email">Email</label>
                <input
                  ref={input}
                  id="email"
                  className="input"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'admin-error' : undefined}
                />
              </div>
              {err}
              <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
                {busy ? <Spinner /> : null} Email me a code
              </button>
            </form>
          </>
        ) : null}

        {step === 'code' ? (
          <>
            {progress(1)}
            <div>
              <h1>Check your email</h1>
              <p className="muted" style={{ marginTop: 8 }} role="status">
                If {email.trim()} belongs to an admin, we&rsquo;ve emailed it a 6-digit code. It expires in 10 minutes.
              </p>
            </div>
            <form onSubmit={verifyEmail} noValidate>
              {codeField('Code from the email')}
              {err}
              <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
                {busy ? <Spinner /> : null} Continue
              </button>
              <button type="button" className={s.linkBtn} onClick={() => go('email')}>
                Use a different email
              </button>
            </form>
          </>
        ) : null}

        {step === 'enroll' ? (
          <>
            {progress(2)}
            <div>
              <h1>Set up your authenticator</h1>
              <p className="muted" style={{ marginTop: 8 }}>
                Scan this with Google Authenticator, Microsoft Authenticator or 1Password. You&rsquo;ll need a code from it every
                time you log in.
              </p>
            </div>
            <div className={s.qrRow}>
              <div className={s.qr}>{enroll ? <img src={enroll.qr} alt="QR code for your authenticator app" /> : null}</div>
              <p className="muted" style={{ fontSize: '0.875rem' }}>
                Can&rsquo;t scan? Add an account by key instead:
                <code className={s.secret}>{enroll ? enroll.secret.match(/.{1,4}/g)!.join(' ') : '…'}</code>
              </p>
            </div>
            <form onSubmit={finishEnroll} noValidate>
              {codeField('Code from the app', 'The 6 digits the app now shows for Auralis AI Admin.')}
              {err}
              <button className="btn btn-primary btn-lg btn-block" disabled={busy || !enroll}>
                {busy ? <Spinner /> : null} Confirm and continue
              </button>
            </form>
          </>
        ) : null}

        {step === 'recovery' ? (
          <>
            {progress(3)}
            <div>
              <h1>Save your recovery codes</h1>
              <p className="muted" style={{ marginTop: 8 }}>
                If you lose your phone, each code gets you in once. This is the only time they&rsquo;re shown. Keep them
                somewhere safe, away from your email.
              </p>
            </div>
            <ul className={s.codes}>
              {recovery.map(c => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <div className={s.row}>
              <button type="button" className="btn btn-secondary" onClick={download}>
                Download as a file
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => void navigator.clipboard?.writeText(recovery.join('\n'))}>
                Copy
              </button>
            </div>
            <label className="choice">
              <input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} />
              <span>
                <strong>I&rsquo;ve saved these codes</strong>
              </span>
            </label>
            <a className="btn btn-primary btn-lg btn-block" href="/admin" aria-disabled={!saved} onClick={e => !saved && e.preventDefault()}>
              Open the admin
            </a>
          </>
        ) : null}

        {step === 'totp' ? (
          <>
            {progress(2, 2)}
            <div>
              <h1>{useRecovery ? 'Use a recovery code' : 'Authenticator code'}</h1>
              <p className="muted" style={{ marginTop: 8 }}>
                {useRecovery
                  ? 'Enter one of the 10 codes you saved when you set up the admin. Each works once.'
                  : 'Open your authenticator app and enter the 6-digit code for Auralis AI Admin.'}
              </p>
            </div>
            <form onSubmit={secondFactor} noValidate>
              {useRecovery ? (
                <div className="field">
                  <label htmlFor="code">Recovery code</label>
                  <input
                    ref={input}
                    id="code"
                    className="input"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="k3f9-2mxq"
                    value={code}
                    onChange={e => setCode(e.target.value)}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'admin-error' : undefined}
                    style={{ fontFamily: 'var(--font-mono)' }}
                  />
                </div>
              ) : (
                codeField('Code from the app')
              )}
              {err}
              <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
                {busy ? <Spinner /> : null} Log in
              </button>
              <button
                type="button"
                className={s.linkBtn}
                onClick={() => {
                  setUseRecovery(!useRecovery);
                  setCode('');
                  setError('');
                }}
              >
                {useRecovery ? 'Use the authenticator app instead' : 'Lost your phone? Use a recovery code'}
              </button>
            </form>
          </>
        ) : null}
      </main>

      <p className={s.authFoot}>For the Auralis AI team only. Every admin action is recorded.</p>
    </div>
  );
}

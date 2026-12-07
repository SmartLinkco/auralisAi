'use client';

import { Eye, Plus, Send, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Dialog, Spinner } from '@/components/dialog';
import { adminApi, PAIRS, type PublishInput, type PublishPreview } from '@/lib/admin';
import { ago } from '@/lib/format';
import { pipsBetween } from '@/lib/trading';
import s from './admin.module.css';
import type { Act, ToastFn } from './shared';

const newKey = () => crypto.randomUUID();

/**
 * Write a signal or tip by hand. Preview shows exactly what members get, after the server has run
 * the pipeline's checks against the live price; any edit clears the preview, so what is sent is
 * always what was previewed.
 */
export function PublishView({ act, toast }: { act: Act; toast: ToastFn }) {
  const [type, setType] = useState<'signal' | 'tip'>('signal');
  const [sig, setSig] = useState({ pair: 'EUR/USD', direction: 'BUY' as 'BUY' | 'SELL', entry: '', stopLoss: '', takeProfit: '', confidence: '', insight: '' });
  const [tip, setTip] = useState({ title: '', intro: '', points: ['', ''] });
  const [preview, setPreview] = useState<PublishPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'preview' | 'send' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [key, setKey] = useState(newKey);

  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPreview(null);
    setError('');
  };
  const setS = edit(setSig);
  const setT = edit(setTip);

  // live arithmetic while typing; the server re-checks everything
  const calc = useMemo(() => {
    const e = Number(sig.entry), sl = Number(sig.stopLoss), tp = Number(sig.takeProfit);
    if (!(e > 0 && sl > 0 && tp > 0)) return null;
    const sidesOk = sig.direction === 'BUY' ? sl < e && e < tp : tp < e && e < sl;
    const risk = pipsBetween(sig.pair, e, sl), reward = pipsBetween(sig.pair, e, tp);
    return { sidesOk, risk, reward, rr: risk ? reward / risk : 0 };
  }, [sig]);

  const body = (): PublishInput =>
    type === 'signal'
      ? {
          type,
          pair: sig.pair,
          direction: sig.direction,
          entry: Number(sig.entry),
          stopLoss: Number(sig.stopLoss),
          takeProfit: Number(sig.takeProfit),
          confidence: sig.confidence ? Number(sig.confidence) : null,
          insight: sig.insight
        }
      : { type, title: tip.title, intro: tip.intro, points: tip.points.map(p => p.trim()).filter(Boolean) };

  const runPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy('preview');
    const r = await act(() => adminApi.previewPublish(body()));
    setBusy(null);
    if (r.ok) setPreview(r);
    else if (r.status === 400 || r.status === 409 || r.status === 502) setError(r.message);
  };

  const send = async () => {
    setConfirm(false);
    setBusy('send');
    const r = await act(() => adminApi.publish(body(), key));
    setBusy(null);
    if (!r.ok) {
      if (r.status === 400 || r.status === 409) setError(r.message);
      return;
    }
    const smsPart = r.sms ? `, ${r.sms.sent} SMS` : '';
    toast(`${type === 'signal' ? 'Signal' : 'Tip'} sent: ${r.delivery.sent} emails${smsPart}${r.delivery.failed ? `, ${r.delivery.failed} failed` : ''}.`);
    setPreview(null);
    setKey(newKey());
    if (type === 'signal') setSig({ ...sig, entry: '', stopLoss: '', takeProfit: '', confidence: '', insight: '' });
    else setTip({ title: '', intro: '', points: ['', ''] });
  };

  const total = preview ? preview.audience.emailPremium + preview.audience.emailFree : 0;
  const err = error ? (
    <p className="form-error" role="alert">
      {error}
    </p>
  ) : null;

  return (
    <>
      <div className={s.head}>
        <div>
          <h1>Publish</h1>
          <p>Send a signal or a tip by hand. It goes through the same checks and delivery as the hourly run, labelled manual.</p>
        </div>
      </div>

      <div className={s.segmented} role="radiogroup" aria-label="What to send">
        {(['signal', 'tip'] as const).map(t => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={type === t}
            onClick={() => {
              setType(t);
              setPreview(null);
              setError('');
            }}
          >
            {t === 'signal' ? 'Trade signal' : 'Trading tip'}
          </button>
        ))}
      </div>

      <div className={s.publish}>
        <form className={s.composer} onSubmit={runPreview} noValidate>
          {type === 'signal' ? (
            <>
              <div className={s.grid2}>
                <div className="field">
                  <label htmlFor="p-pair">Pair</label>
                  <select id="p-pair" className="input" value={sig.pair} onChange={e => setS({ ...sig, pair: e.target.value })}>
                    {PAIRS.map(p => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </div>
                <fieldset className={s.dirPick}>
                  <legend>Direction</legend>
                  {(['BUY', 'SELL'] as const).map(d => (
                    <label key={d} data-dir={d}>
                      <input type="radio" name="dir" checked={sig.direction === d} onChange={() => setS({ ...sig, direction: d })} />
                      {d}
                    </label>
                  ))}
                </fieldset>
              </div>
              <div className={s.grid3}>
                {(
                  [
                    ['entry', 'Entry'],
                    ['stopLoss', 'Stop loss'],
                    ['takeProfit', 'Take profit']
                  ] as const
                ).map(([k, label]) => (
                  <div className="field" key={k}>
                    <label htmlFor={`p-${k}`}>{label}</label>
                    <input
                      id={`p-${k}`}
                      className={`input ${s.monoInput}`}
                      inputMode="decimal"
                      placeholder={sig.pair.endsWith('JPY') ? '150.250' : '1.10250'}
                      value={sig[k]}
                      onChange={e => setS({ ...sig, [k]: e.target.value.replace(/[^\d.]/g, '') })}
                    />
                  </div>
                ))}
              </div>
              <p className={s.calc} aria-live="polite">
                {calc ? (
                  calc.sidesOk ? (
                    <>
                      Risk <b>{calc.risk}</b> pips · reward <b>{calc.reward}</b> pips · R:R{' '}
                      <b className={calc.rr >= 1 ? s.ok : s.bad}>1:{Math.round(calc.rr * 10) / 10}</b>
                      {calc.rr < 1 ? ' (must be at least 1:1)' : null}
                    </>
                  ) : (
                    <span className={s.bad}>
                      A {sig.direction} needs {sig.direction === 'BUY' ? 'stop loss < entry < take profit' : 'take profit < entry < stop loss'}.
                    </span>
                  )
                ) : (
                  'Enter the three levels to see the risk and reward.'
                )}
              </p>
              <div className="field">
                <label htmlFor="p-conf">Confidence (optional)</label>
                <input
                  id="p-conf"
                  className="input"
                  inputMode="numeric"
                  placeholder="50 to 100"
                  value={sig.confidence}
                  onChange={e => setS({ ...sig, confidence: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                  style={{ maxWidth: 160 }}
                />
                <span className="hint">Shown in the email and SMS. Leave empty to leave it out.</span>
              </div>
              <div className="field">
                <label htmlFor="p-why">Why this setup</label>
                <textarea
                  id="p-why"
                  className="input"
                  rows={4}
                  maxLength={2000}
                  value={sig.insight}
                  onChange={e => setS({ ...sig, insight: e.target.value })}
                  style={{ minHeight: 110, paddingTop: 10, resize: 'vertical' }}
                />
                <span className="hint">Members read this under the levels. Plain words: structure, zone, what would cancel it.</span>
              </div>
            </>
          ) : (
            <>
              <div className="field">
                <label htmlFor="t-title">Title</label>
                <input id="t-title" className="input" maxLength={120} value={tip.title} onChange={e => setT({ ...tip, title: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="t-intro">Intro</label>
                <textarea
                  id="t-intro"
                  className="input"
                  rows={3}
                  maxLength={1000}
                  value={tip.intro}
                  onChange={e => setT({ ...tip, intro: e.target.value })}
                  style={{ minHeight: 90, paddingTop: 10, resize: 'vertical' }}
                />
              </div>
              <fieldset className={s.points}>
                <legend>Key points</legend>
                {tip.points.map((p, i) => (
                  <div key={i} className={s.pointRow}>
                    <input
                      className="input"
                      aria-label={`Point ${i + 1}`}
                      maxLength={200}
                      value={p}
                      onChange={e => setT({ ...tip, points: tip.points.map((x, j) => (j === i ? e.target.value : x)) })}
                    />
                    {tip.points.length > 1 ? (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove point ${i + 1}`}
                        onClick={() => setT({ ...tip, points: tip.points.filter((_, j) => j !== i) })}
                      >
                        <X size={16} aria-hidden />
                      </button>
                    ) : null}
                  </div>
                ))}
                {tip.points.length < 8 ? (
                  <button type="button" className="btn btn-ghost" style={{ justifySelf: 'start' }} onClick={() => setT({ ...tip, points: [...tip.points, ''] })}>
                    <Plus size={16} aria-hidden /> Add a point
                  </button>
                ) : null}
              </fieldset>
            </>
          )}
          {err}
          <button className="btn btn-secondary btn-lg" disabled={busy !== null}>
            {busy === 'preview' ? <Spinner /> : <Eye size={18} aria-hidden />} {preview ? 'Preview again' : 'Check and preview'}
          </button>
        </form>

        <aside className={s.previewPane} aria-labelledby="h-preview">
          <h2 id="h-preview">What members get</h2>
          {preview ? (
            <>
              {preview.check ? (
                <ul className={s.checks}>
                  <li className={s.ok}>Levels on the right sides, R:R {preview.check.riskReward}</li>
                  <li className={s.ok}>
                    Entry {preview.check.distancePct}% from the live price {preview.check.livePrice}
                  </li>
                  <li>
                    Stop {preview.check.stopLossPips} pips · target {preview.check.takeProfitPips} pips
                  </li>
                </ul>
              ) : null}
              {preview.recentSignal ? (
                <p className={s.warnNote}>
                  A {preview.recentSignal.pair} signal went out {ago(preview.recentSignal.at)}
                  {preview.recentSignal.generator === 'manual' ? ' (manual)' : ''}. Free members get only the first signal each day.
                </p>
              ) : null}
              <dl className={s.audience}>
                <div>
                  <dt>Email</dt>
                  <dd>
                    {total} members{' '}
                    <span className="muted">
                      ({preview.audience.emailPremium} Premium, {preview.audience.emailFree} Free)
                    </span>
                  </dd>
                </div>
                {preview.audience.freeSkipped ? (
                  <div>
                    <dt>Skipped</dt>
                    <dd className="muted">{preview.audience.freeSkipped} Free members already had today&rsquo;s signal</dd>
                  </div>
                ) : null}
                {preview.sms !== null ? (
                  <div>
                    <dt>SMS</dt>
                    <dd>
                      {preview.audience.smsConfigured ? `${preview.audience.sms} Premium members` : <span className="muted">SMS is not set up</span>}
                    </dd>
                  </div>
                ) : null}
              </dl>
              {preview.sms ? (
                <div className={s.smsPreview}>
                  <span>SMS · {preview.sms.length}/160</span>
                  <p>{preview.sms}</p>
                </div>
              ) : null}
              <div className={s.emailFrame}>
                <span>
                  Email · <b>{preview.email.subject}</b>
                </span>
                <iframe title="Email preview" sandbox="" srcDoc={preview.email.html} />
              </div>
              <button type="button" className="btn btn-primary btn-lg btn-block" onClick={() => setConfirm(true)} disabled={busy !== null}>
                {busy === 'send' ? <Spinner /> : <Send size={18} aria-hidden />} Send to {total} member{total === 1 ? '' : 's'}
              </button>
            </>
          ) : (
            <p className={s.empty}>
              Fill in the form and press &ldquo;Check and preview&rdquo;. Nothing is sent until you confirm.
            </p>
          )}
        </aside>
      </div>

      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={type === 'signal' ? `Send ${sig.direction} ${sig.pair} now?` : 'Send this tip now?'}
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void send()}>
              Send now
            </button>
          </>
        }
      >
        <p>
          It goes to {total} member{total === 1 ? '' : 's'} by email
          {preview?.sms && preview.audience.sms ? ` and ${preview.audience.sms} by SMS` : ''} straight away, and can&rsquo;t be unsent.
          {type === 'signal' ? ' It is tracked to take profit or stop loss like any other signal.' : ''}
        </p>
      </Dialog>
    </>
  );
}

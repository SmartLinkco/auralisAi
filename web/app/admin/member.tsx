'use client';

import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Spinner } from '@/components/dialog';
import { actionLabel, adminApi, type MemberDetail, type Role } from '@/lib/admin';
import { ago, date, dateTime, ghs } from '@/lib/format';
import s from './admin.module.css';
import { ReasonDialog, type Act, type ToastFn } from './shared';

type Pending = null | 'premium' | 'suspend' | 'restore' | 'delete';

const SUPPORT_MAX_DAYS = 7;
const DAY_CHOICES = [1, 3, 7, 30, 90, 365];

/** One member: plan, contact details, recent activity, and what this role may change. */
export function MemberView({ id, role, act, toast, onBack }: { id: string; role: Role; act: Act; toast: ToastFn; onBack: () => void }) {
  const [d, setD] = useState<MemberDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [days, setDays] = useState(7);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', signalEmails: true, signalSms: true });
  const [busy, setBusy] = useState(false);

  const canEdit = role === 'owner' || role === 'support';
  const maxDays = role === 'owner' ? 3660 : SUPPORT_MAX_DAYS;

  const load = useCallback(async () => {
    const r = await act(() => adminApi.member(id));
    if (r.ok) {
      setD(r);
      setForm({ name: r.member.name, phone: r.member.phone ?? '', signalEmails: r.member.signalEmails, signalSms: r.member.signalSms });
    } else if (r.status === 404) setMissing(true);
  }, [act, id]);

  useEffect(() => void load(), [load]);

  const back = (
    <button type="button" className="btn btn-ghost" onClick={onBack} style={{ justifySelf: 'start', marginLeft: -12 }}>
      <ArrowLeft size={16} aria-hidden /> All members
    </button>
  );

  if (missing) {
    return (
      <>
        {back}
        <p className={s.empty}>This account no longer exists.</p>
      </>
    );
  }
  if (!d) {
    return (
      <p className={s.empty} role="status">
        <Spinner /> Loading the member…
      </p>
    );
  }

  const m = d.member;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await act(() =>
      adminApi.editMember(id, { name: form.name.trim(), phone: form.phone.trim() || null, signalEmails: form.signalEmails, signalSms: form.signalSms })
    );
    setBusy(false);
    if (!r.ok) return;
    toast('Details saved.');
    setEditing(false);
    void load();
  };

  const resend = async () => {
    const r = await act(() => adminApi.resendCode(id));
    if (r.ok) toast(`A new login code is on its way to ${m.email}.`);
  };

  const finish = async (reason: string | null) => {
    const what = pending;
    if (reason === null || !what) return setPending(null);
    const r =
      what === 'premium'
        ? await act(() => adminApi.grantPremium(id, days, reason))
        : what === 'delete'
          ? await act(() => adminApi.deleteMember(id, reason))
          : await act(() => adminApi.setSuspended(id, what === 'suspend', reason));
    if (!r.ok) return;
    setPending(null);
    if (what === 'delete') {
      toast('Account deleted. Personal details are removed; payment records stay.');
      return onBack();
    }
    toast(
      what === 'premium'
        ? `Premium ${d.plan.premium ? 'extended' : 'given'}: ${days} day${days === 1 ? '' : 's'}.`
        : what === 'suspend'
          ? `${m.email} is suspended and logged out.`
          : `${m.email} can log in again.`
    );
    void load();
  };

  const planLine = d.plan.premium
    ? `Premium until ${date(d.plan.expiresAt)}${d.plan.renews ? ', renews by card' : d.plan.status === 'cancelled' ? ', cancelled (no renewal)' : ''}`
    : d.plan.plan === 'premium' && d.plan.expiresAt
      ? `Free (Premium ended ${date(d.plan.expiresAt)})`
      : 'Free';

  return (
    <>
      {back}
      <div className={s.head}>
        <div>
          <h1>{m.name || m.email}</h1>
          <p>
            {m.email} · joined {date(m.createdAt)}
            {m.status === 'suspended' ? (
              <>
                {' '}
                · <span className={s.bad}>Suspended</span>
              </>
            ) : null}
          </p>
        </div>
        {canEdit ? (
          <div className={s.actions}>
            <button type="button" className="btn btn-secondary" onClick={() => void resend()} disabled={m.status !== 'active'}>
              Send login code
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setPending('premium')}>
              {d.plan.premium ? 'Extend Premium' : 'Give Premium'}
            </button>
          </div>
        ) : null}
      </div>

      <div className={s.split}>
        <section className={s.section} aria-labelledby="h-plan">
          <h2 id="h-plan">Plan and contact</h2>
          {editing ? (
            <form className={s.editForm} onSubmit={save} noValidate>
              <div className="field">
                <label htmlFor="m-name">Name</label>
                <input id="m-name" className="input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="m-phone">Phone</label>
                <input
                  id="m-phone"
                  className="input"
                  inputMode="tel"
                  placeholder="024 123 4567"
                  value={form.phone}
                  onChange={e => setForm({ ...form, phone: e.target.value })}
                />
                <span className="hint">Leave empty to remove it.</span>
              </div>
              <label className="choice">
                <input type="checkbox" checked={form.signalEmails} onChange={e => setForm({ ...form, signalEmails: e.target.checked })} />
                <span>
                  <strong>Signal and tip emails</strong>
                </span>
              </label>
              <label className="choice">
                <input type="checkbox" checked={form.signalSms} onChange={e => setForm({ ...form, signalSms: e.target.checked })} />
                <span>
                  <strong>Signal SMS (Premium)</strong>
                </span>
              </label>
              <div className={s.row}>
                <button className="btn btn-primary" disabled={busy}>
                  {busy ? <Spinner /> : null} Save
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setEditing(false)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <dl className={s.facts}>
              <div>
                <dt>Plan</dt>
                <dd>{planLine}</dd>
              </div>
              <div>
                <dt>Phone</dt>
                <dd className={s.mono}>{m.phone ?? '—'}</dd>
              </div>
              <div>
                <dt>Signal emails</dt>
                <dd>{m.signalEmails ? 'On' : 'Off'}</dd>
              </div>
              <div>
                <dt>Signal SMS</dt>
                <dd>{m.signalSms ? 'On' : 'Off'}</dd>
              </div>
              <div>
                <dt>Sent in 30 days</dt>
                <dd>
                  {d.deliveries30d.length
                    ? d.deliveries30d.map(x => `${x.n} by ${x.channel === 'sms' ? 'SMS' : x.channel}`).join(', ')
                    : 'Nothing'}
                </dd>
              </div>
              {canEdit ? (
                <div>
                  <dt />
                  <dd>
                    <button type="button" className={s.linkBtn} onClick={() => setEditing(true)}>
                      Edit details
                    </button>
                  </dd>
                </div>
              ) : null}
            </dl>
          )}
        </section>

        <section className={s.section} aria-labelledby="h-logins">
          <h2 id="h-logins">Recent logins</h2>
          {d.logins.length ? (
            <ul className={s.list}>
              {d.logins.map((l, i) => (
                <li key={i}>
                  <span>{dateTime(l.at)}</span>
                  <time dateTime={l.at}>{ago(l.at)}</time>
                  <small>{[l.ip, l.userAgent?.replace(/\(.*?\)/g, '').slice(0, 60)].filter(Boolean).join(' · ')}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className={s.empty}>Never logged in.</p>
          )}
        </section>
      </div>

      {d.payments ? (
        <section className={s.section} aria-labelledby="h-pay">
          <h2 id="h-pay">Payments</h2>
          {d.payments.length ? (
            <div className={s.tableWrap}>
              <table className={`${s.table} ${s.stack} ${s.stack2}`}>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Amount</th>
                    <th scope="col">Status</th>
                    <th scope="col">Paystack reference</th>
                  </tr>
                </thead>
                <tbody>
                  {d.payments.map(p => (
                    <tr key={p.reference}>
                      <td>{dateTime(p.paidAt)}</td>
                      <td data-label="Amount">
                        {p.currency} {ghs(p.amountMinor / 100)}
                      </td>
                      <td data-label="Status" className={p.status === 'success' ? s.ok : p.status === 'failed' ? s.bad : undefined}>
                        {p.status === 'success' ? 'Paid' : p.status === 'failed' ? 'Failed' : 'Refunded'}
                      </td>
                      <td className={`${s.mono} ${s.wide}`} data-label="Paystack reference">{p.reference}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={s.empty}>No payments.</p>
          )}
        </section>
      ) : null}

      <section className={s.section} aria-labelledby="h-hist">
        <h2 id="h-hist">History</h2>
        {d.history.length ? (
          <ul className={s.list}>
            {d.history.map((h, i) => (
              <li key={i}>
                <span>
                  {actionLabel(h.action)}
                  {h.byAdmin ? <span className="muted"> (admin)</span> : null}
                  {typeof h.details?.days === 'number' ? <span className="muted"> · {String(h.details.days)} days</span> : null}
                </span>
                <time dateTime={h.at}>{dateTime(h.at)}</time>
                {typeof h.details?.reason === 'string' ? <small>&ldquo;{h.details.reason}&rdquo;</small> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.empty}>Nothing recorded yet.</p>
        )}
      </section>

      {canEdit ? (
        <section className={s.section} aria-labelledby="h-access">
          <h2 id="h-access">Access</h2>
          <div className={s.row}>
            {m.status === 'suspended' ? (
              <button type="button" className="btn btn-secondary" onClick={() => setPending('restore')}>
                Restore access
              </button>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={() => setPending('suspend')}>
                Suspend
              </button>
            )}
            {role === 'owner' ? (
              <button type="button" className="btn btn-danger" onClick={() => setPending('delete')}>
                Delete account
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      <ReasonDialog
        open={pending === 'premium'}
        title={d.plan.premium ? 'Extend Premium' : 'Give Premium'}
        confirm={`${d.plan.premium ? 'Extend' : 'Give'} ${days} day${days === 1 ? '' : 's'}`}
        body={
          d.plan.premium
            ? `Added on top of the time left (until ${date(d.plan.expiresAt)}). No payment is taken.`
            : 'Starts now. No payment is taken.'
        }
        extra={
          <fieldset className="choices">
            <legend>How long</legend>
            <div className={s.dayChoices}>
              {DAY_CHOICES.filter(n => n <= maxDays).map(n => (
                <label key={n} className="choice">
                  <input type="radio" name="days" checked={days === n} onChange={() => setDays(n)} />
                  <span>
                    <strong>{n === 365 ? '1 year' : `${n} day${n === 1 ? '' : 's'}`}</strong>
                  </span>
                </label>
              ))}
            </div>
            {role !== 'owner' ? <span className="hint">Support can give up to {SUPPORT_MAX_DAYS} days.</span> : null}
          </fieldset>
        }
        onDone={finish}
      />
      <ReasonDialog
        open={pending === 'suspend'}
        title="Suspend this account?"
        confirm="Suspend"
        danger
        body={`${m.email} is logged out now, can't log in, and gets no signals until restored. Their plan time keeps running.`}
        onDone={finish}
      />
      <ReasonDialog
        open={pending === 'restore'}
        title="Restore access?"
        confirm="Restore"
        body={`${m.email} can log in again and receive signals.`}
        onDone={finish}
      />
      <ReasonDialog
        open={pending === 'delete'}
        title="Delete this account?"
        confirm="Delete account"
        danger
        body={`Removes ${m.email}'s name, email and phone and stops any card renewal. Payment records stay. This can't be undone.`}
        onDone={finish}
      />
    </>
  );
}

'use client';

import { Pause, Play, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Spinner } from '@/components/dialog';
import { adminApi, type AutotradeAdmin, type Role } from '@/lib/admin';
import { ago, dateTime } from '@/lib/format';
import s from './admin.module.css';
import { ReasonDialog, type Act, type ToastFn } from './shared';

const STATUS: Record<string, string> = {
  sent: 'Sent to the EA',
  placed: 'Pending order',
  filled: 'Open',
  skipped: 'Skipped',
  failed: 'Failed',
  closed: 'Closed',
  cancelled: 'Cancelled'
};

/** Members' connected MT5 accounts, what their EAs did, and the switch that stops all of them. */
export function AutotradeView({ act, role, toast }: { act: Act; role: Role; toast: ToastFn }) {
  const [d, setD] = useState<AutotradeAdmin | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'pause' | 'resume' | null>(null);
  const [offFor, setOffFor] = useState<AutotradeAdmin['accounts'][number] | null>(null);
  const canPause = role === 'owner' || role === 'analyst';
  const canSwitchOff = canPause || role === 'support';

  const load = useCallback(async () => {
    setBusy(true);
    const r = await act(() => adminApi.autotrade());
    setBusy(false);
    if (r.ok) setD(r);
  }, [act]);
  useEffect(() => void load(), [load]);

  if (!d) {
    return (
      <p className={s.empty} role="status">
        <Spinner /> Loading auto-trading…
      </p>
    );
  }

  const w = d.week;
  return (
    <>
      <div className={s.head}>
        <div>
          <h1>Auto-trading</h1>
          <p>Premium members&rsquo; MetaTrader 5 accounts. Each runs the Auralis EA, which picks up new signals within a few seconds and places them with the member&rsquo;s own settings.</p>
        </div>
        <div className={s.headActions}>
          {canPause ? (
            d.pause.paused ? (
              <button type="button" className="btn btn-primary" onClick={() => setConfirm('resume')}>
                <Play size={16} aria-hidden /> Resume auto-trading
              </button>
            ) : (
              <button type="button" className="btn btn-danger" onClick={() => setConfirm('pause')}>
                <Pause size={16} aria-hidden /> Pause for everyone
              </button>
            )
          ) : null}
          <button type="button" className="btn btn-secondary" onClick={() => void load()} disabled={busy}>
            <RefreshCw size={16} aria-hidden /> Refresh
          </button>
        </div>
      </div>

      <ul className={s.status} aria-label="Auto-trading status">
        <li data-tone={d.pause.paused ? 'bad' : 'ok'}>
          <span className={s.statusLabel}>New trades</span>
          <strong>{d.pause.paused ? 'Paused for everyone' : 'Running'}</strong>
          <small>{d.pause.paused ? `${d.pause.reason ?? ''}${d.pause.by ? ` (${d.pause.by}, ${d.pause.at ? ago(d.pause.at) : "recently"})` : ''}` : 'EAs receive new signals'}</small>
        </li>
        <li data-tone={d.totals.online ? 'ok' : 'info'}>
          <span className={s.statusLabel}>EAs online now</span>
          <strong>
            {d.totals.online} of {d.totals.connected}
          </strong>
          <small>Checked in within 5 minutes</small>
        </li>
        <li data-tone="info">
          <span className={s.statusLabel}>Switched on</span>
          <strong>{d.totals.on}</strong>
          <small>{d.totals.real} on real-money accounts</small>
        </li>
        <li data-tone={w.failed ? 'warn' : 'ok'}>
          <span className={s.statusLabel}>Last 7 days</span>
          <strong>{(w.filled ?? 0) + (w.closed ?? 0) + (w.placed ?? 0)} placed</strong>
          <small>
            {w.skipped ?? 0} skipped · {w.failed ?? 0} failed
          </small>
        </li>
      </ul>

      <section className={s.section} aria-labelledby="h-aacc">
        <h2 id="h-aacc">Connected accounts</h2>
        {d.accounts.length ? (
          <div className={s.tableWrap}>
            <table className={`${s.table} ${s.stack}`}>
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  <th scope="col">Account</th>
                  <th scope="col">EA</th>
                  <th scope="col">Size</th>
                  <th scope="col">Auto-trading</th>
                </tr>
              </thead>
              <tbody>
                {d.accounts.map(a => (
                  <tr key={a.id}>
                    <td>
                      {a.name || a.email}
                      <small>{a.email}</small>
                    </td>
                    <td data-label="Account">
                      {a.label}
                      <small>
                        {[a.accountType === 'real' ? 'Real money' : a.accountType === 'demo' ? 'Demo' : a.accountType, a.broker, a.balance !== null ? `${a.balance.toFixed(2)} ${a.currency ?? ''}` : null]
                          .filter(Boolean)
                          .join(' · ') || 'Not connected yet'}
                      </small>
                    </td>
                    <td data-label="EA">
                      <span className={a.online ? s.ok : a.lastSeenAt ? s.bad : s.dim}>{a.online ? 'Online' : a.lastSeenAt ? 'Offline' : 'Never connected'}</span>
                      <small>{a.lastSeenAt ? `${ago(a.lastSeenAt)}${a.eaVersion ? `, v${a.eaVersion}` : ''}` : ''}</small>
                    </td>
                    <td data-label="Size">
                      {a.settings.sizing === 'risk' ? `${a.settings.riskPct}% risk` : `${a.settings.lots} lots`}
                      <small>
                        {a.settings.maxOpenTrades} open max · −{a.settings.maxDailyLossPct}% a day
                      </small>
                    </td>
                    <td data-label="Auto-trading">
                      {a.enabled ? <span className="pill pill-live">On</span> : <span className={s.dim}>Off</span>}
                      {a.enabled && canSwitchOff ? (
                        <button type="button" className="btn btn-ghost" onClick={() => setOffFor(a)}>
                          Switch off
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={s.empty}>No member has connected an account yet.</p>
        )}
      </section>

      <section className={s.section} aria-labelledby="h-aexec">
        <h2 id="h-aexec">Recent executions</h2>
        {d.executions.length ? (
          <div className={s.tableWrap}>
            <table className={`${s.table} ${s.stack}`}>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Signal</th>
                  <th scope="col">Account</th>
                  <th scope="col">What happened</th>
                  <th scope="col">Lots</th>
                  <th scope="col">Result</th>
                </tr>
              </thead>
              <tbody>
                {d.executions.map(x => (
                  <tr key={x.id}>
                    <td>{dateTime(x.at)}</td>
                    <td data-label="Signal">
                      {x.direction ? <span className={`dir dir-${x.direction}`}>{x.direction}</span> : null} {x.pair}
                    </td>
                    <td data-label="Account">
                      {x.account}
                      <small>{x.email}</small>
                    </td>
                    <td className={s.wide} data-label="What happened">
                      <span className={x.status === 'failed' ? s.bad : x.status === 'skipped' || x.status === 'cancelled' ? s.dim : undefined}>{STATUS[x.status] ?? x.status}</span>
                      {x.reason ? <small>{x.reason}</small> : null}
                    </td>
                    <td className={s.mono} data-label="Lots">
                      {x.lots ?? '—'}
                    </td>
                    <td className={s.mono} data-label="Result">
                      {x.profit === null ? '—' : <span className={x.profit >= 0 ? s.ok : s.bad}>{`${x.profit > 0 ? '+' : ''}${x.profit.toFixed(2)}`}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={s.empty}>No signal has been sent to an EA yet.</p>
        )}
      </section>

      <ReasonDialog
        open={confirm === 'pause'}
        title="Pause auto-trading for everyone?"
        body="No EA receives new signals until you resume. Trades already open stay open, with their stop loss and take profit. Signals published while paused are never placed."
        confirm="Pause for everyone"
        danger
        onDone={async reason => {
          if (!reason) return setConfirm(null);
          const r = await act(() => adminApi.setAutotradePaused(true, reason));
          setConfirm(null);
          if (r.ok) {
            toast('Auto-trading paused for everyone.');
            void load();
          }
        }}
      />
      <ReasonDialog
        open={confirm === 'resume'}
        title="Resume auto-trading?"
        body="EAs receive new signals again from now. Needs a fresh authenticator code."
        confirm="Resume"
        onDone={async reason => {
          if (!reason) return setConfirm(null);
          const r = await act(() => adminApi.setAutotradePaused(false, reason));
          setConfirm(null);
          if (r.ok) {
            toast('Auto-trading resumed.');
            void load();
          }
        }}
      />
      <ReasonDialog
        open={Boolean(offFor)}
        title={`Switch off ${offFor?.label ?? ''}?`}
        body={`${offFor?.email ?? 'The member'} stops receiving new trades on this account. Open trades are left as they are. The member can switch it back on.`}
        confirm="Switch off"
        danger
        onDone={async reason => {
          const a = offFor;
          if (!reason || !a) return setOffFor(null);
          const r = await act(() => adminApi.autotradeAccountOff(a.id, reason));
          setOffFor(null);
          if (r.ok) {
            toast(`Auto-trading switched off for ${a.label}.`);
            void load();
          }
        }}
      />
    </>
  );
}

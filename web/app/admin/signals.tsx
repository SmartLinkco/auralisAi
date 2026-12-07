'use client';

import { Pause, Play, RefreshCw, Zap } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Dialog, Spinner } from '@/components/dialog';
import { adminApi, type JobRun, type Role, type SignalsState } from '@/lib/admin';
import { ago, dateTime, price, RESULT_LABEL } from '@/lib/format';
import s from './admin.module.css';
import { ReasonDialog, type Act, type ToastFn } from './shared';

export const OUTCOME_TEXT: Record<string, string> = {
  published: 'Signal published',
  would_publish: 'Would publish (dry run)',
  no_setup: 'No setup passed the checks',
  rejected: 'Setup failed the checks',
  ai_declined: 'Review declined the setup',
  recent_signal: 'Skipped: signal sent recently',
  grok_live: 'Skipped: Grok is the live generator',
  locked: 'Skipped: a run was in progress',
  market_closed: 'Market closed',
  paused: 'Skipped: paused',
  failed: 'Failed',
  not_configured: 'Not configured',
  skipped: 'Nothing to check',
  done: 'Checked open signals'
};

const outcomeTone = (o: unknown) =>
  o === 'published' ? s.ok : o === 'failed' ? s.bad : o === 'paused' || o === 'locked' ? s.warnTxt : undefined;

/** Why a run found nothing: the job stores a reason and, for rejected setups, the scores. */
function runDetail(d: JobRun['details']) {
  if (!d) return null;
  const parts: string[] = [];
  if (typeof d.pair === 'string') parts.push(d.pair);
  if (typeof d.confidence === 'number') parts.push(`confidence ${d.confidence}`);
  if (typeof d.stage === 'string') parts.push(`at ${d.stage === 'ai' ? 'review' : 'market data'}`);
  if (typeof d.reason === 'string' && d.reason) parts.push(d.reason);
  if (d.scores && typeof d.scores === 'object') {
    const top = Object.entries(d.scores as Record<string, number>)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, v]) => `${k} ${v}`);
    if (top.length) parts.push(`best: ${top.join(', ')}`);
  }
  if (typeof d.tip === 'string') parts.push(`tip sent: ${d.tip}`);
  if (typeof d.sent === 'number') parts.push(`${d.sent} emails${typeof d.smsSent === 'number' ? `, ${d.smsSent} SMS` : ''}`);
  return parts.join(' · ') || null;
}

export function SignalsView({ role, act, toast }: { role: Role; act: Act; toast: ToastFn }) {
  const [d, setD] = useState<SignalsState | null>(null);
  const [pending, setPending] = useState<null | 'pause' | 'resume' | 'run' | { cancel: string; label: string }>(null);
  const [running, setRunning] = useState(false);
  const canAct = role === 'owner' || role === 'analyst';

  const load = useCallback(async () => {
    const r = await act(() => adminApi.signals());
    if (r.ok) setD(r);
  }, [act]);

  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 60_000);
    return () => clearInterval(t);
  }, [load]);

  if (!d) {
    return (
      <p className={s.empty} role="status">
        <Spinner /> Loading signals…
      </p>
    );
  }

  const sch = d.schedule;
  const finish = async (reason: string | null) => {
    const p = pending;
    if (reason === null || !p) return setPending(null);
    if (p === 'pause' || p === 'resume') {
      const r = await act(() => adminApi.setPaused(p === 'pause', reason));
      if (!r.ok) return;
      toast(p === 'pause' ? 'Hourly run paused. Members get no new signals until you resume.' : 'Hourly run resumed from the next :05.');
    } else if (typeof p === 'object') {
      const r = await act(() => adminApi.cancelSignal(p.cancel, reason));
      if (!r.ok) return;
      toast(`${p.label} cancelled.`);
    }
    setPending(null);
    void load();
  };

  const runNow = async () => {
    setPending(null);
    setRunning(true);
    const r = await act(() => adminApi.runSignals());
    setRunning(false);
    if (r.ok) {
      const o = r.result;
      toast(
        o.outcome === 'published'
          ? `Signal published${o.pair ? ` on ${o.pair}` : ''} and sent to members.`
          : `${OUTCOME_TEXT[o.outcome] ?? o.outcome}${o.reason ? `: ${o.reason}` : ''}. Nothing was sent.`
      );
    }
    void load();
  };

  return (
    <>
      <div className={s.head}>
        <div>
          <h1>Signals</h1>
          <p>The hourly check, its recent runs and the signals it published.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          <RefreshCw size={16} aria-hidden /> Refresh
        </button>
      </div>

      <section className={s.control} aria-labelledby="h-sched">
        <div>
          <h2 id="h-sched">
            Hourly run{' '}
            <span className={sch.paused ? s.warnTxt : s.ok}>{sch.paused ? 'paused' : 'on'}</span>
          </h2>
          <p className="muted">
            {sch.paused
              ? `Paused ${sch.at ? ago(sch.at) : ''}${sch.by ? ` by ${sch.by}` : ''}${sch.reason ? `: “${sch.reason}”` : ''}.`
              : 'Checks the 8 pairs at :05 past each hour while the market is open.'}{' '}
            The market is {sch.marketOpen ? 'open' : 'closed'} now.
            {canAct && !sch.configured ? ' Run now is unavailable: market data or the review model is not set up on this server.' : null}
            {canAct && sch.configured && !sch.marketOpen ? ' Run now opens with the market on Sunday at 22:00 UTC.' : null}
          </p>
        </div>
        {canAct ? (
          <div className={s.actions}>
            {sch.paused ? (
              <button type="button" className="btn btn-secondary" onClick={() => setPending('resume')}>
                <Play size={16} aria-hidden /> Resume
              </button>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={() => setPending('pause')}>
                <Pause size={16} aria-hidden /> Pause
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setPending('run')}
              disabled={running || !sch.marketOpen || !sch.configured}
              title={!sch.marketOpen ? 'The market is closed' : undefined}
            >
              {running ? <Spinner /> : <Zap size={16} aria-hidden />} {running ? 'Running… up to a minute' : 'Run check now'}
            </button>
          </div>
        ) : null}
      </section>

      <div className={s.split}>
        <section className={s.section} aria-labelledby="h-runs">
          <div className={s.sectionHead}>
            <h2 id="h-runs">Recent runs</h2>
            <span>Newest first</span>
          </div>
          {d.runs.length ? (
            <ul className={s.list}>
              {d.runs.slice(0, 24).map((r, i) => {
                const o = r.details?.outcome;
                const detail = runDetail(r.details);
                return (
                  <li key={i}>
                    <span className={outcomeTone(o)}>{OUTCOME_TEXT[String(o)] ?? String(o ?? 'Ran')}</span>
                    <time dateTime={r.at} title={dateTime(r.at)}>
                      {ago(r.at)}
                    </time>
                    {detail ? <small>{detail}</small> : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={s.empty}>No runs recorded yet.</p>
          )}
        </section>

        <section className={s.section} aria-labelledby="h-manual">
          <div className={s.sectionHead}>
            <h2 id="h-manual">Manual runs</h2>
            <span>From this admin</span>
          </div>
          {d.manualRuns.length ? (
            <ul className={s.list}>
              {d.manualRuns.map((r, i) => (
                <li key={i}>
                  <span className={outcomeTone(r.details?.outcome)}>{OUTCOME_TEXT[String(r.details?.outcome)] ?? 'Ran'}</span>
                  <time dateTime={r.at}>{ago(r.at)}</time>
                </li>
              ))}
            </ul>
          ) : (
            <p className={s.empty}>None yet.</p>
          )}
        </section>
      </div>

      <section className={s.section} aria-labelledby="h-list">
        <h2 id="h-list">Published signals</h2>
        {d.signals.length ? (
          <div className={s.tableWrap}>
            <table className={`${s.table} ${s.stack}`}>
              <thead>
                <tr>
                  <th scope="col">Sent</th>
                  <th scope="col">Signal</th>
                  <th scope="col">Entry</th>
                  <th scope="col">Stop loss</th>
                  <th scope="col">Take profit</th>
                  <th scope="col">Result</th>
                  {canAct ? (
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {d.signals.map(x => {
                  const open = x.status === 'live' && !x.result;
                  const label = `${x.direction ?? ''} ${x.pair ?? ''}`.trim();
                  return (
                    <tr key={x.id}>
                      <td>
                        {dateTime(x.createdAt)}
                        <small>{x.generator === 'manual' ? 'Manual' : `Confidence ${x.confidence ?? '—'}`}</small>
                      </td>
                      <td data-label="Signal">
                        {x.direction ? <span className={`dir dir-${x.direction}`}>{x.direction}</span> : null} {x.pair}
                      </td>
                      <td className={s.mono} data-label="Entry">{price(x.pair, x.entry)}</td>
                      <td className={s.mono} data-label="Stop loss">{price(x.pair, x.stopLoss)}</td>
                      <td className={s.mono} data-label="Take profit">{price(x.pair, x.takeProfit)}</td>
                      <td data-label="Result">
                        {open ? (
                          <span className="pill pill-live">Open</span>
                        ) : (
                          <>
                            <span className={x.result === 'tp_hit' ? s.ok : x.result === 'sl_hit' ? s.bad : undefined}>
                              {x.result ? RESULT_LABEL[x.result] ?? x.result : x.status}
                            </span>
                            {x.pips !== null ? (
                              <small className={s.mono}>
                                {x.pips > 0 ? '+' : ''}
                                {x.pips} pips
                              </small>
                            ) : null}
                          </>
                        )}
                      </td>
                      {canAct ? (
                        <td className={s.wide}>
                          {open ? (
                            <div className={s.actions}>
                              <button type="button" className="btn btn-ghost" onClick={() => setPending({ cancel: x.id, label })}>
                                Cancel
                              </button>
                            </div>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={s.empty}>No signals yet.</p>
        )}
      </section>

      <ReasonDialog
        open={pending === 'pause'}
        title="Pause the hourly run?"
        confirm="Pause"
        body="No new signals go out until someone resumes it. Open signals are still tracked to take profit or stop loss, and you can still run a check by hand."
        onDone={finish}
      />
      <ReasonDialog
        open={pending === 'resume'}
        title="Resume the hourly run?"
        confirm="Resume"
        body="The next check runs at :05 past the hour while the market is open."
        onDone={finish}
      />
      <ReasonDialog
        open={typeof pending === 'object' && pending !== null}
        title={typeof pending === 'object' && pending ? `Cancel ${pending.label}?` : 'Cancel signal'}
        confirm="Cancel signal"
        danger
        body="It is closed as cancelled, stops being tracked, and shows as cancelled in members' history. Members are not messaged; tell them separately if they may have placed it."
        onDone={finish}
      />
      <RunDialog open={pending === 'run'} onClose={() => setPending(null)} onRun={() => void runNow()} />
    </>
  );
}

function RunDialog({ open, onClose, onRun }: { open: boolean; onClose: () => void; onRun: () => void }) {
  return (
    <ReasonlessConfirm
      open={open}
      onClose={onClose}
      onConfirm={onRun}
      title="Run the signal check now?"
      body="The same checks as the hourly run, on live prices. If a setup passes, the signal goes to members straight away by email and SMS. It's skipped if a signal went out in the last 4 hours."
      confirm="Run check"
    />
  );
}


function ReasonlessConfirm(p: { open: boolean; onClose: () => void; onConfirm: () => void; title: string; body: string; confirm: string }) {
  return (
    <Dialog
      open={p.open}
      onClose={p.onClose}
      title={p.title}
      actions={
        <>
          <button type="button" className="btn btn-secondary" onClick={p.onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={p.onConfirm}>
            {p.confirm}
          </button>
        </>
      }
    >
      <p>{p.body}</p>
    </Dialog>
  );
}

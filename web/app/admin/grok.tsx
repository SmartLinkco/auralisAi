'use client';

import { ExternalLink, Play, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Spinner } from '@/components/dialog';
import { adminApi, type GrokState, type Role } from '@/lib/admin';
import { ago, dateTime, price, RESULT_LABEL } from '@/lib/format';
import s from './admin.module.css';
import type { Act } from './shared';

const BIAS: Record<string, string> = { up: 'Up', down: 'Down', none: 'No bias' };
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : null);
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};

type Run = { phase: 'idle' } | { phase: 'gold'; until: number } | { phase: 'starting' } | { phase: 'waiting'; since: number; lastReport: string | null } | { phase: 'done'; text: string };

/** After a start, the page checks for the Bot's report this often, for this long. */
const POLL_MS = 30_000;
const POLL_FOR_MS = 15 * 60_000;

export function GrokView({ act, role }: { act: Act; role: Role }) {
  const [d, setD] = useState<GrokState | null>(null);
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<Run>({ phase: 'idle' });
  const [tick, setTick] = useState(0);
  const latestId = useRef<string | null>(null);
  const canRun = role === 'owner' || role === 'analyst';

  const load = useCallback(async () => {
    setBusy(true);
    const r = await act(() => adminApi.grok());
    setBusy(false);
    if (r.ok) {
      setD(r);
      latestId.current = r.reports[0]?.id ?? null;
    }
  }, [act]);

  useEffect(() => void load(), [load]);

  const start = useCallback(
    async (goldDone: boolean) => {
      setRun({ phase: 'starting' });
      const r = await act(() => adminApi.runGrok(goldDone));
      if (!r.ok) return setRun({ phase: 'idle' });
      if (r.step === 'gold') return setRun({ phase: 'gold', until: Date.now() + r.waitSeconds * 1000 });
      const res = r.result;
      if (res.outcome === 'started') setRun({ phase: 'waiting', since: Date.now(), lastReport: latestId.current });
      else setRun({ phase: 'done', text: res.outcome === 'skipped' ? `Skipped: ${res.reason}` : `The Bot refused the start (${res.stage}${res.status ? ` ${res.status}` : ''}). See Routine starts below.` });
      void load();
    },
    [act, load]
  );

  // gold fetched: count down to the next minute, then start the Bot
  useEffect(() => {
    if (run.phase !== 'gold') return;
    const left = run.until - Date.now();
    if (left <= 0) return void start(true);
    const t = setTimeout(() => setTick(x => x + 1), Math.min(1000, left));
    return () => clearTimeout(t);
  }, [run, tick, start]);

  // started: look for the report until it arrives
  useEffect(() => {
    if (run.phase !== 'waiting') return;
    if (latestId.current && latestId.current !== run.lastReport) return setRun({ phase: 'done', text: 'Report received: see Latest analysis and Shadow trades.' });
    if (Date.now() - run.since > POLL_FOR_MS) return setRun({ phase: 'done', text: 'No report after 15 minutes. Check the routine\u2019s chat in the Grok app.' });
    const t = setTimeout(() => void load().then(() => setTick(x => x + 1)), POLL_MS);
    return () => clearTimeout(t);
  }, [run, tick, load]);

  const status =
    run.phase === 'gold'
      ? `Gold price fetched. Starting the Bot in ${Math.max(0, Math.ceil((run.until - Date.now()) / 1000))} s (the price feed allows 8 symbols a minute).`
      : run.phase === 'starting'
        ? 'Starting…'
        : run.phase === 'waiting'
          ? `Bot started ${Math.round((Date.now() - run.since) / 60000)} min ago. Waiting for its report; this page checks every 30 s.`
          : run.phase === 'done'
            ? run.text
            : '';
  const running = run.phase === 'gold' || run.phase === 'starting' || run.phase === 'waiting';

  if (!d) {
    return (
      <p className={s.empty} role="status">
        <Spinner /> Loading Grok research…
      </p>
    );
  }

  const latest = d.reports[0];
  const steps = [
    { done: d.setup.connector, label: 'Connector token', hint: 'GROK_CONNECTOR_TOKEN' },
    { done: d.setup.webhook, label: 'Routine webhook', hint: 'GROK_BOT_WEBHOOK_URL and GROK_BOT_WEBHOOK_KEY' },
    { done: d.setup.schedule, label: 'Schedule', hint: 'Weekdays 07:20, 11:20, 15:20, 19:20 UTC' }
  ];

  const setupBlock = (
    <>
          <ul className={s.status} aria-label="Setup">
            {steps.map(x => (
              <li key={x.label} data-tone={x.done ? 'ok' : 'bad'}>
                <span className={s.statusLabel}>{x.label}</span>
                <strong>{x.done ? 'Done' : 'Not set'}</strong>
                <small>{x.hint}</small>
              </li>
            ))}
            <li data-tone="info">
              <span className={s.statusLabel}>Sends signals to members</span>
              <strong>{d.live ? 'Yes: Grok is live' : 'No: shadow only'}</strong>
              <small>Switch the generator in Strategy</small>
            </li>
          </ul>
          <p className={s.endpoint}>
            Connector URL for the Bot: <code className={s.mono}>{d.setup.endpoint}</code>
          </p>
    </>
  );
  const allDone = steps.every(x => x.done);

  return (
    <>
      <div className={s.head}>
        <div>
          <h1>Grok research</h1>
          <p>
            Your Grok Bot reads news and X, then proposes trades. Each is checked and scored against real prices as a shadow
            trade; {d.live ? 'while Grok is live, the best qualifying one per run is also sent to members.' : 'members receive none while the hourly engine is live.'}
          </p>
        </div>
        <div className={s.headActions}>
          {canRun ? (
            <button type="button" className="btn btn-primary" onClick={() => void start(false)} disabled={running}>
              {running ? <Spinner /> : <Play size={16} aria-hidden />} Run research now
            </button>
          ) : null}
          <button type="button" className="btn btn-secondary" onClick={() => void load()} disabled={busy}>
            <RefreshCw size={16} aria-hidden /> Refresh
          </button>
        </div>
      </div>
      <p className={s.runStatus} role="status" aria-live="polite">
        {status}
      </p>

      {allDone ? (
        <details className={s.setupDone}>
          <summary>
            <span className={s.dotOk} aria-hidden /> Setup complete · {d.live ? 'Grok is live: it sends signals to members' : 'Shadow only: members receive none'}
          </summary>
          {setupBlock}
        </details>
      ) : (
        setupBlock
      )}

      <dl className={s.figures}>
        <div className={s.figure}>
          <dd>{d.totals.open}</dd>
          <dt>Shadow trades open</dt>
        </div>
        <div className={s.figure}>
          <dd>{d.totals.closed}</dd>
          <dt>Closed</dt>
          <small>Results in Track record → Grok (shadow)</small>
        </div>
        <div className={s.figure}>
          <dd>{d.totals.rejected}</dd>
          <dt>Rejected by the checks</dt>
        </div>
        <div className={s.figure}>
          <dd>{d.triggers[0] ? ago(d.triggers[0].at) : '—'}</dd>
          <dt>Last routine start</dt>
          <small>{d.triggers[0] ? d.triggers[0].details.outcome : 'Not run yet'}</small>
        </div>
      </dl>

      <section className={s.section} aria-labelledby="h-greport">
        <div className={s.sectionHead}>
          <h2 id="h-greport">Latest analysis</h2>
          {latest ? (
            <span>
              {dateTime(latest.createdAt)} · {latest.proposed} proposed, {latest.accepted} accepted
            </span>
          ) : null}
        </div>
        {latest?.analysis.length ? (
          <ul className={s.biasList}>
            {latest.analysis.map(a => (
              <li key={a.pair}>
                <div className={s.biasHead}>
                  <strong>{a.pair}</strong>
                  <span className={s.bias} data-bias={a.bias}>
                    {BIAS[a.bias]}
                  </span>
                  <span className={s.dim}>conviction {a.conviction}</span>
                </div>
                {a.reasons?.length ? (
                  <ul className={s.reasons}>
                    {a.reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                ) : null}
                {a.events?.length ? (
                  <p className={s.events}>
                    Coming up:{' '}
                    {a.events.map((e, i) => (
                      <span key={i}>
                        {i ? ' · ' : ''}
                        {e.name}
                        {e.at ? ` (${e.at})` : ''}
                        {e.impact === 'high' ? <b className={s.bad}> high impact</b> : null}
                      </span>
                    ))}
                  </p>
                ) : null}
                {a.sources?.length ? (
                  <p className={s.sources}>
                    {a.sources.map((src, i) => {
                      const u = safeUrl(src.url);
                      return u ? (
                        <a key={i} href={u} target="_blank" rel="noopener noreferrer nofollow">
                          {src.title || host(u)} <ExternalLink size={12} aria-hidden />
                        </a>
                      ) : null;
                    })}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.empty}>No report yet. After setup, the routine reports four times each weekday.</p>
        )}
      </section>

      <section className={s.section} aria-labelledby="h-gtrades">
        <h2 id="h-gtrades">Shadow trades</h2>
        {d.trades.length ? (
          <div className={s.tableWrap}>
            <table className={`${s.table} ${s.stack}`}>
              <thead>
                <tr>
                  <th scope="col">Proposed</th>
                  <th scope="col">Signal</th>
                  <th scope="col">Entry</th>
                  <th scope="col">Stop loss</th>
                  <th scope="col">Take profit</th>
                  <th scope="col">Status</th>
                  <th scope="col">Why</th>
                </tr>
              </thead>
              <tbody>
                {d.trades.map(x => (
                  <tr key={x.id}>
                    <td>
                      {dateTime(x.createdAt)}
                      <small>{x.confidence === null ? 'No confidence given' : `Confidence ${x.confidence}`}</small>
                    </td>
                    <td data-label="Signal">
                      <span className={`dir dir-${x.direction}`}>{x.direction}</span> {x.pair}
                    </td>
                    <td className={s.mono} data-label="Entry">
                      {price(x.pair, x.entry)}
                    </td>
                    <td className={s.mono} data-label="Stop loss">
                      {price(x.pair, x.stopLoss)}
                    </td>
                    <td className={s.mono} data-label="Take profit">
                      {price(x.pair, x.takeProfit)}
                    </td>
                    <td data-label="Status">
                      {x.status === 'open' ? (
                        <span className="pill pill-live">Open</span>
                      ) : x.status === 'rejected' ? (
                        <span className={s.dim}>Rejected</span>
                      ) : (
                        <span className={x.result === 'tp_hit' ? s.ok : x.result === 'sl_hit' ? s.bad : undefined}>
                          {RESULT_LABEL[x.result ?? ''] ?? x.result}
                        </span>
                      )}
                      {x.pips !== null ? (
                        <small className={s.mono}>
                          {x.pips > 0 ? '+' : ''}
                          {x.pips} pips
                        </small>
                      ) : null}
                    </td>
                    <td className={s.wide} data-label={x.status === 'rejected' ? 'Why rejected' : 'Why'}>
                      <small>{x.status === 'rejected' ? x.rejectReason : x.reason || '—'}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={s.empty}>No shadow trades yet.</p>
        )}
      </section>

      <section className={s.section} aria-labelledby="h-gruns">
        <h2 id="h-gruns">Routine starts</h2>
        {d.triggers.length ? (
          <ul className={s.list}>
            {d.triggers.map((x, i) => (
              <li key={i}>
                <span className={x.details.outcome === 'failed' ? s.bad : undefined}>
                  {x.details.outcome === 'started'
                    ? `Started (${x.details.pairs ?? 0} pairs sent)`
                    : x.details.outcome === 'skipped'
                      ? `Skipped: ${x.details.reason}`
                      : `Failed at ${x.details.stage}${x.details.status ? ` (${x.details.status})` : ''}: ${x.details.reason ?? ''}`}
                </span>
                <time dateTime={x.at}>{dateTime(x.at)}</time>
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.empty}>The schedule hasn&rsquo;t started the routine yet.</p>
        )}
      </section>
    </>
  );
}

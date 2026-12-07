'use client';

import { Check, ExternalLink, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Spinner } from '@/components/dialog';
import { adminApi, type GrokState } from '@/lib/admin';
import { ago, dateTime, RESULT_LABEL } from '@/lib/format';
import s from './admin.module.css';
import type { Act } from './shared';

const BIAS: Record<string, string> = { up: 'Up', down: 'Down', none: 'No bias' };
const price = (pair: string, v: number) => v.toFixed(pair.includes('JPY') ? 3 : 5);
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : null);
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};

export function GrokView({ act }: { act: Act }) {
  const [d, setD] = useState<GrokState | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    const r = await act(() => adminApi.grok());
    setBusy(false);
    if (r.ok) setD(r);
  }, [act]);

  useEffect(() => void load(), [load]);

  if (!d) {
    return (
      <p className={s.empty} role="status">
        <Spinner /> Loading Grok research…
      </p>
    );
  }

  const latest = d.reports[0];
  const steps = [
    { done: d.setup.connector, label: 'Connector token set', hint: 'GROK_CONNECTOR_TOKEN, also added to the Bot as a custom connector' },
    { done: d.setup.webhook, label: 'Routine webhook set', hint: 'GROK_BOT_WEBHOOK_URL and GROK_BOT_WEBHOOK_KEY' },
    { done: d.setup.schedule, label: 'Schedule secret set', hint: 'CRON_SECRET; the QStash schedule runs at 07:20, 11:20, 15:20 and 19:20 UTC on weekdays' }
  ];

  return (
    <>
      <div className={s.head}>
        <div>
          <h1>Grok research</h1>
          <p>
            Your Grok Bot reads news and X, then proposes trades. They&rsquo;re recorded as shadow trades and scored against real
            prices. Members don&rsquo;t receive them.
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void load()} disabled={busy}>
          <RefreshCw size={16} aria-hidden /> Refresh
        </button>
      </div>

      <section className={s.section} aria-labelledby="h-gsetup">
        <h2 id="h-gsetup">Setup</h2>
        <ul className={s.list}>
          {steps.map(x => (
            <li key={x.label}>
              <span>
                {x.done ? <Check size={16} aria-hidden className={s.ok} /> : <X size={16} aria-hidden className={s.bad} />} {x.label}
                <span className="sr-only">{x.done ? ': done' : ': not yet'}</span>
              </span>
              <small>{x.hint}</small>
            </li>
          ))}
          <li>
            <span>Connector URL for the Bot</span>
            <small className={s.mono}>{d.setup.endpoint}</small>
          </li>
        </ul>
      </section>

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

'use client';

import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ORDER_LABEL, ORDER_STATE_LABEL, RESULT_LABEL, date, dateTime, price } from '@/lib/format';
import { researchApi, type RejectedTrade, type ResearchState, type ResearchTrade } from '@/lib/research';
import s from './dashboard.module.css';

const signedR = (r: number) => `${r > 0 ? '+' : ''}${r.toFixed(2)} R`;
const tone = (v: number | null) => (v === null || v === 0 ? '' : v > 0 ? s.tp : s.sl);

/**
 * Research trades: setups our analysis tracks against real prices without sending them. Kept apart
 * from signals (own tab, own results); nothing here is emailed, texted or auto-traded.
 */
export function ResearchTab({ premium, onUpgrade }: { premium: boolean; onUpgrade: () => void }) {
  const [d, setD] = useState<ResearchState | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const r = await researchApi.get();
    if (r.ok) {
      setD(r);
      setErr('');
    } else setErr(r.message);
  }, []);
  useEffect(() => {
    void load();
  }, [load, premium]);

  if (err)
    return (
      <div className={`${s.panel} ${s.empty}`} role="alert">
        <p>{err}</p>
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  if (!d) return <div className={`${s.panel} ${s.skel}`} aria-busy="true" aria-label="Loading research trades" />;

  if (!d.premium)
    return (
      <div className={`${s.panel} ${s.empty}`}>
        <p>
          <strong>Research trades are part of Premium.</strong>
        </p>
        <p className="muted">
          Besides the signals we send, our analysis tracks more setups against real prices. Premium members can follow every one of
          them here, with their own results, kept apart from the signal record.
        </p>
        <button type="button" className="btn btn-primary" onClick={onUpgrade}>
          Upgrade to Premium
        </button>
      </div>
    );

  const { stats, trades, rejected, rejectedStats: rj } = d;
  const open = trades.filter(t => t.status === 'open');
  const closed = trades.filter(t => t.status === 'closed');
  return (
    <div className={s.research}>
      <p className={s.researchNote}>
        These are not signals. They aren&rsquo;t sent to you, auto-trade never places them, and their results are kept apart from the
        signal record. Use them to see what else our analysis is watching.
      </p>

      <section className={s.panel} aria-labelledby="rs-h">
        <div className={s.panelHead}>
          <h2 id="rs-h">Results so far</h2>
          <span className="muted">{stats.since ? `Since ${date(stats.since)}` : 'No trades yet'}</span>
        </div>
        <dl className={s.researchStats}>
          <div>
            <dt>Closed</dt>
            <dd className="num">{stats.closed}</dd>
          </div>
          <div>
            <dt>Take profit / stop loss</dt>
            <dd className="num">
              {stats.takeProfit} / {stats.stopLoss}
            </dd>
          </div>
          <div>
            <dt>Win rate</dt>
            <dd className="num">{stats.winRate === null ? '—' : `${stats.winRate}%`}</dd>
          </div>
          <div>
            <dt>Net result</dt>
            <dd className={`num ${tone(stats.netR)}`}>{stats.closed ? signedR(stats.netR) : '—'}</dd>
          </div>
        </dl>
        <p className={s.researchHint}>
          R measures a result against the trade&rsquo;s risk: +2 R gained twice the stop-loss distance, −1 R lost it. Win rate counts
          take profit against stop loss.
        </p>
      </section>

      <TradeTable kind="open" title="Being tracked" id="rt-open" rows={open} empty="Nothing is being tracked right now. New research trades appear here as they are found." />
      <TradeTable kind="closed" title="Closed" id="rt-closed" rows={closed} empty="No research trade has closed yet." />
      <TradeTable
        kind="rejected"
        title="Stopped by the checks"
        id="rt-rejected"
        rows={rejected}
        empty="No research trade has been stopped by the checks."
        summary={
          rj.total ? (
            <>
              Trades our checks turned down, still followed against real prices to show what would have happened.{' '}
              {rj.closed ? (
                <>
                  Of the <span className="num">{rj.closed}</span> decided: <span className="num">{rj.takeProfit}</span> take profit,{' '}
                  <span className="num">{rj.stopLoss}</span> stop loss, net <span className={`num ${tone(rj.netR)}`}>{signedR(rj.netR)}</span>.
                </>
              ) : (
                'None decided yet.'
              )}
            </>
          ) : null
        }
      />

      <div className={s.researchFoot}>
        <button type="button" className="btn btn-ghost" onClick={() => void load()}>
          <RefreshCw size={16} aria-hidden /> Refresh
        </button>
      </div>
    </div>
  );
}

type Kind = 'open' | 'closed' | 'rejected';

function TradeTable({
  kind,
  title,
  id,
  rows,
  empty,
  summary
}: {
  kind: Kind;
  title: string;
  id: string;
  rows: Array<ResearchTrade | RejectedTrade>;
  empty: string;
  summary?: React.ReactNode;
}) {
  const showR = kind !== 'open';
  return (
    <section className={`${s.panel} ${s.tableWrap}`} aria-labelledby={id}>
      <div className={s.panelHead}>
        <h2 id={id}>{title}</h2>
        <span className="muted num">{rows.length}</span>
      </div>
      {summary ? <p className={s.researchHint}>{summary}</p> : null}
      {rows.length ? (
        <table className={`${s.table} ${s.stackTable}`}>
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr>
              <th scope="col">Found</th>
              <th scope="col">Trade</th>
              <th scope="col" className={s.r}>Entry</th>
              <th scope="col" className={s.r}>Stop loss</th>
              <th scope="col" className={s.r}>Take profit</th>
              <th scope="col">{kind === 'open' ? 'Status' : kind === 'rejected' ? 'What would have happened' : 'Result'}</th>
              {showR ? <th scope="col" className={s.r}>R</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map(t => (
              <tr key={t.id}>
                <td className={`muted ${s.stFound}`}>{dateTime(t.timestamp)}</td>
                <td className={s.stTrade}>
                  <span className={`dir dir-${t.direction}`}>{t.direction}</span> <strong>{t.pair}</strong>
                  {t.orderType ? <span className={s.tradeType}> · {ORDER_LABEL[t.orderType]}</span> : null}
                  {'why' in t ? <span className={s.tradeWhy}>{t.why}</span> : null}
                  {t.note ? <span className={s.tradeNote}>{t.note}</span> : null}
                </td>
                <td data-label="Entry" className={`num ${s.r}`}>{price(t.pair, t.entry)}</td>
                <td data-label="Stop loss" className={`num ${s.r} ${s.sl}`}>{price(t.pair, t.stopLoss)}</td>
                <td data-label="Take profit" className={`num ${s.r} ${s.tp}`}>{price(t.pair, t.takeProfit)}</td>
                <td className={s.stStatus}>
                  <Status t={t} kind={kind} />
                </td>
                {showR ? <td data-label="R" className={`num ${s.r} ${s.stR} ${tone(t.r)}`}>{t.r === null ? '—' : signedR(t.r)}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className={`muted ${s.noRows}`}>{empty}</p>
      )}
    </section>
  );
}

function Status({ t, kind }: { t: ResearchTrade; kind: Kind }) {
  if (t.result) return <span className={`${s.result} ${s[`res_${t.result}`] ?? ''}`}>{RESULT_LABEL[t.result] ?? t.result}</span>;
  if (kind === 'rejected')
    return <span className="muted">{'scoreable' in t && t.scoreable ? 'Being followed' : 'Can’t be scored: its levels don’t make a trade'}</span>;
  return (
    <span className={s.researchTag} title={t.order?.text}>
      {t.order ? ORDER_STATE_LABEL[t.order.state] : 'Tracking'}, not a signal
    </span>
  );
}

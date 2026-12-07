'use client';

import { Bot, Cpu, Download, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Spinner } from '@/components/dialog';
import { adminApi, PAIRS, type GeneratorState, type Role, type Strategy, type StrategyKey, type StrategyState, type TrackRecord } from '@/lib/admin';
import { dateTime } from '@/lib/format';
import s from './admin.module.css';
import { ReasonDialog, type Act, type ToastFn } from './shared';

const FIELDS: Array<{ key: StrategyKey; label: string; hint: string; unit?: string }> = [
  { key: 'minConfidence', label: 'Minimum confidence', hint: 'After the code adds and removes points for what it verified in the prices.', unit: '%' },
  { key: 'minFactors', label: 'Minimum verified factors', hint: 'Of 4: structure aligned, discount or premium zone, liquidity sweep, at an order block.' },
  { key: 'minRiskReward', label: 'Minimum risk:reward', hint: 'Applies to manual signals too.', unit: '1 :' },
  { key: 'minSetupScore', label: 'Minimum setup score', hint: 'The best pair must reach this before the review model is asked.' },
  { key: 'maxEntryDistancePct', label: 'Entry distance from price', hint: 'Furthest the entry may be from the live price. Applies to manual signals too.', unit: '%' },
  { key: 'maxShownConfidence', label: 'Highest confidence shown', hint: 'Members never see a figure above this: no trade is certain.', unit: '%' },
  { key: 'signalGapHours', label: 'Hours between signals', hint: 'The hourly run skips if one of its signals went out within this time.', unit: 'h' }
];

const LABEL: Record<string, string> = Object.fromEntries([...FIELDS.map(f => [f.key, f.label]), ['pairs', 'Pairs']]);

const show = (v: unknown) => (Array.isArray(v) ? v.join(', ') : String(v));

/** One change in words; for pairs, only what was switched on or off. */
function describe(k: string, before: unknown, after: unknown) {
  if (k === 'pairs' && Array.isArray(before) && Array.isArray(after)) {
    const on = after.filter(p => !before.includes(p));
    const off = before.filter(p => !after.includes(p));
    return [on.length ? `${on.join(', ')} on` : '', off.length ? `${off.join(', ')} off` : ''].filter(Boolean).join(', ');
  }
  return `${LABEL[k] ?? k} ${show(before)} → ${show(after)}`;
}

export function StrategyView({ role, act, toast }: { role: Role; act: Act; toast: ToastFn }) {
  const [d, setD] = useState<StrategyState | null>(null);
  const [form, setForm] = useState<Omit<Strategy, 'version'> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const canEdit = role === 'owner' || role === 'analyst';

  const load = useCallback(async () => {
    const r = await act(() => adminApi.strategy());
    if (r.ok) {
      setD(r);
      const { version: _v, ...values } = r.strategy;
      setForm(values);
    }
  }, [act]);

  useEffect(() => void load(), [load]);

  const changed = useMemo(() => {
    if (!d || !form) return [];
    const cur = d.strategy as unknown as Record<string, unknown>;
    return (Object.keys(form) as Array<keyof typeof form>).filter(k => JSON.stringify(form[k]) !== JSON.stringify(cur[k]));
  }, [d, form]);

  if (!d || !form) {
    return (
      <p className={s.empty} role="status">
        <Spinner /> Loading the strategy…
      </p>
    );
  }

  const save = async (reason: string | null) => {
    if (reason === null) return setConfirm(false);
    const r = await act(() => adminApi.saveStrategy(form, reason));
    if (!r.ok) return;
    setConfirm(false);
    toast(`Strategy version ${r.strategy.version} saved. It applies from the next run.`);
    void load();
  };

  const { version: _dv, ...defaults } = d.defaults;

  return (
    <>
      <div className={s.head}>
        <div>
          <h1>Strategy</h1>
          <p>
            The rules every signal must pass. Version {d.strategy.version}
            {d.strategy.version === 0 ? ' (the defaults)' : ''}. Changes apply from the next run.
          </p>
        </div>
        {canEdit ? (
          <button type="button" className="btn btn-ghost" onClick={() => setForm(defaults)}>
            <RotateCcw size={16} aria-hidden /> Fill in the defaults
          </button>
        ) : null}
      </div>

      <GeneratorPanel role={role} act={act} toast={toast} />

      <form
        className={s.strategyForm}
        onSubmit={e => {
          e.preventDefault();
          if (changed.length) setConfirm(true);
        }}
        noValidate
      >
        <fieldset disabled={!canEdit} className={s.strategyGrid}>
          {FIELDS.map(f => {
            const b = d.bounds[f.key];
            const v = form[f.key];
            const isChanged = changed.includes(f.key);
            return (
              <div key={f.key} className={s.setting} data-changed={isChanged}>
                <label htmlFor={`st-${f.key}`}>{f.label}</label>
                <div className={s.settingInput}>
                  {f.unit === '1 :' ? <span>1 :</span> : null}
                  <input
                    id={`st-${f.key}`}
                    className="input"
                    type="number"
                    min={b.min}
                    max={b.max}
                    step={b.step}
                    value={v}
                    onChange={e => setForm({ ...form, [f.key]: e.target.value === '' ? b.min : Number(e.target.value) })}
                    aria-describedby={`st-${f.key}-hint`}
                  />
                  {f.unit && f.unit !== '1 :' ? <span>{f.unit}</span> : null}
                </div>
                <span id={`st-${f.key}-hint`} className="hint">
                  {f.hint} Allowed {b.min} to {b.max}; default {defaults[f.key]}.
                  {v < b.min || v > b.max ? <b className={s.bad}> Outside the allowed range.</b> : null}
                </span>
              </div>
            );
          })}
          <fieldset className={s.pairPick} data-changed={changed.includes('pairs')}>
            <legend>Pairs the hourly run analyses</legend>
            <div>
              {PAIRS.map(p => (
                <label key={p} className="choice">
                  <input
                    type="checkbox"
                    checked={form.pairs.includes(p)}
                    onChange={e =>
                      setForm({ ...form, pairs: e.target.checked ? PAIRS.filter(x => x === p || form.pairs.includes(x)) : form.pairs.filter(x => x !== p) })
                    }
                  />
                  <span>
                    <strong>{p}</strong>
                  </span>
                </label>
              ))}
            </div>
            {!form.pairs.length ? <span className={`hint ${s.bad}`}>Keep at least one pair on.</span> : null}
          </fieldset>
        </fieldset>
        {canEdit ? (
          <div className={s.saveBar} data-dirty={changed.length > 0}>
            <span>{changed.length ? `${changed.length} change${changed.length === 1 ? '' : 's'}: ${changed.map(k => LABEL[k]).join(', ')}` : 'No changes'}</span>
            <div className={s.row}>
              {changed.length ? (
                <button type="button" className="btn btn-secondary" onClick={() => void load()}>
                  Discard
                </button>
              ) : null}
              <button className="btn btn-primary" disabled={!changed.length || !form.pairs.length}>
                Save as version {d.strategy.version + 1}
              </button>
            </div>
          </div>
        ) : null}
      </form>

      <section className={s.section} aria-labelledby="h-shist">
        <h2 id="h-shist">Changes</h2>
        {d.history.length ? (
          <ul className={s.list}>
            {d.history.map((h, i) => (
              <li key={i}>
                <span>
                  Version {h.details.version}:{' '}
                  {h.details.changed.map(k => describe(k, h.details.before[k], h.details.after[k])).join('; ')}
                </span>
                <time dateTime={h.at}>{dateTime(h.at)}</time>
                <small>&ldquo;{h.details.reason}&rdquo;</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.empty}>No changes yet: the defaults are in force.</p>
        )}
      </section>

      <ReasonDialog
        open={confirm}
        title={`Save strategy version ${d.strategy.version + 1}?`}
        confirm="Save"
        body={
          <ul className={s.diffList}>
            {changed.map(k => (
              <li key={k}>
                {k === 'pairs' ? (
                  <>
                    Pairs: <b>{describe(k, d.strategy.pairs, form.pairs)}</b>
                  </>
                ) : (
                  <>
                    {LABEL[k]}: {show((d.strategy as unknown as Record<string, unknown>)[k])} → <b>{show(form[k])}</b>
                  </>
                )}
              </li>
            ))}
          </ul>
        }
        onDone={save}
      />
    </>
  );
}

/* ---------- track record ---------- */

const pct = (v: number | null) => (v === null ? '—' : `${v}%`);
const signed = (v: number | null) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v}`);

export function TrackRecordView({ act }: { act: Act }) {
  const [months, setMonths] = useState(12);
  const [source, setSource] = useState<'all' | 'pipeline' | 'manual' | 'grok'>('all');
  const [d, setD] = useState<TrackRecord | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setBusy(true);
    void act(() => adminApi.trackRecord(months, source)).then(r => {
      if (!live) return;
      setBusy(false);
      if (r.ok) setD(r);
    });
    return () => {
      live = false;
    };
  }, [act, months, source]);

  const t = d?.total;
  const table = (title: string, id: string, rows: TrackRecord['byMonth'], first: string, label?: (k: string) => string) => (
    <section className={s.section} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {rows.length ? (
        <div className={s.tableWrap}>
          <table className={`${s.table} ${s.numTable} ${s.stack}`}>
            <thead>
              <tr>
                <th scope="col">{first}</th>
                <th scope="col">Signals</th>
                <th scope="col">TP</th>
                <th scope="col">SL</th>
                <th scope="col">Expired</th>
                <th scope="col">Not filled</th>
                <th scope="col">Take profit rate</th>
                <th scope="col">Net pips</th>
                <th scope="col">Best / worst</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.key}>
                  <th scope="row">{label ? label(r.key) : r.key}</th>
                  <td data-label="Signals">{r.signals}</td>
                  <td data-label="TP">{r.tp}</td>
                  <td data-label="SL">{r.sl}</td>
                  <td data-label="Expired">{r.expired}</td>
                  <td data-label="Not filled">{r.notFilled}</td>
                  <td data-label="Take profit rate">{pct(r.winRate)}</td>
                  <td data-label="Net pips" className={r.pips > 0 ? s.ok : r.pips < 0 ? s.bad : undefined}>{signed(r.pips)}</td>
                  <td data-label="Best / worst">
                    {signed(r.best)} / {signed(r.worst)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className={s.empty}>No closed signals in this period.</p>
      )}
    </section>
  );

  const monthName = (k: string) => new Date(`${k}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <>
      <div className={s.head}>
        <div>
          <h1>Track record</h1>
          <p>Closed signals only. Private to the admin: members and the public site don&rsquo;t see this.</p>
        </div>
        <a className="btn btn-secondary" href={`/api/v2/admin/track-record.csv?months=${months}${source === 'grok' ? '&source=grok' : ''}`} download>
          <Download size={16} aria-hidden /> Download CSV
        </a>
      </div>

      <div className={s.filters}>
        <div className="field">
          <label htmlFor="tr-months">Period</label>
          <select id="tr-months" className="input" value={months} onChange={e => setMonths(Number(e.target.value))}>
            <option value={1}>Last month</option>
            <option value={3}>Last 3 months</option>
            <option value={6}>Last 6 months</option>
            <option value={12}>Last 12 months</option>
            <option value={36}>Last 3 years</option>
          </select>
        </div>
        <div className={s.segmented} role="radiogroup" aria-label="Source">
          {(['all', 'pipeline', 'manual', 'grok'] as const).map(x => (
            <button key={x} type="button" role="radio" aria-checked={source === x} onClick={() => setSource(x)}>
              {x === 'all' ? 'All sent' : x === 'pipeline' ? 'Hourly run' : x === 'manual' ? 'Manual' : 'Grok (shadow)'}
            </button>
          ))}
        </div>
        {busy ? <Spinner /> : null}
      </div>

      {t ? (
        <>
          <dl className={s.figures}>
            <div className={s.figure}>
              <dd>{t.signals}</dd>
              <dt>Closed signals</dt>
              <small>{d!.open} still open</small>
            </div>
            <div className={s.figure}>
              <dd>{pct(t.winRate)}</dd>
              <dt>Take profit rate</dt>
              <small>
                {t.tp} TP · {t.sl} SL · {t.expired} expired{t.notFilled ? ` · ${t.notFilled} not filled` : ''}
                {t.cancelled ? ` · ${t.cancelled} cancelled` : ''}
              </small>
            </div>
            <div className={s.figure}>
              <dd className={t.pips > 0 ? s.ok : t.pips < 0 ? s.bad : undefined}>{signed(t.pips)}</dd>
              <dt>Net pips</dt>
              <small>{t.avgPips === null ? '' : `${signed(t.avgPips)} a signal on average`}</small>
            </div>
            <div className={s.figure}>
              <dd>
                {signed(t.best)} <span className={s.dim}>/</span> {signed(t.worst)}
              </dd>
              <dt>Best / worst</dt>
            </div>
          </dl>
          {table('By month', 'h-tr-month', d!.byMonth, 'Month', monthName)}
          {table('By pair', 'h-tr-pair', d!.byPair, 'Pair')}
          {source === 'all'
            ? table('By source', 'h-tr-src', d!.bySource, 'Source', k => (k === 'manual' ? 'Manual' : k === 'grok' ? 'Grok Bot (live)' : 'Hourly run'))
            : table('By direction', 'h-tr-dir', d!.byDirection, 'Direction')}
        </>
      ) : (
        <p className={s.empty} role="status">
          <Spinner /> Loading…
        </p>
      )}
    </>
  );
}

const GENERATORS = [
  {
    id: 'engine' as const,
    icon: <Cpu size={20} aria-hidden />,
    name: 'Hourly engine',
    text: 'Checks the member pairs at :05 every hour with the rules below, and asks the review model about the best setup.'
  },
  {
    id: 'grok' as const,
    icon: <Bot size={20} aria-hidden />,
    name: 'Grok Bot',
    text: 'Researches news and X four times each weekday. Its most confident trade that passes the rules below (and its confidence bar) goes out; the rest stay in shadow.'
  }
];

/** Which generator sends signals to members. Everyone with Strategy sees it; the Owner switches it. */
function GeneratorPanel({ role, act, toast }: { role: Role; act: Act; toast: ToastFn }) {
  const [g, setG] = useState<GeneratorState | null>(null);
  const [target, setTarget] = useState<'engine' | 'grok' | null>(null);
  const isOwner = role === 'owner';

  const load = useCallback(async () => {
    const r = await act(() => adminApi.generator());
    if (r.ok) setG(r);
  }, [act]);
  useEffect(() => void load(), [load]);

  if (!g) return null;
  const st = g.grokStats;
  const checks = [
    { label: 'Closed shadow trades', value: `${st.closedTrades} of ${g.bar.minTrades}`, ok: st.closedTrades >= g.bar.minTrades },
    { label: 'Weeks of results', value: `${st.weeks} of ${g.bar.minWeeks}`, ok: st.weeks >= g.bar.minWeeks },
    { label: 'Average per trade', value: st.avgR === null ? '—' : `${st.avgR > 0 ? '+' : ''}${st.avgR} R (needs +${g.bar.minAvgR})`, ok: st.avgR !== null && st.avgR > g.bar.minAvgR }
  ];

  const done = async (reason: string | null) => {
    if (reason === null || !target) return setTarget(null);
    const r = await act(() => adminApi.setGenerator(target, reason));
    if (!r.ok) return;
    setTarget(null);
    toast(target === 'grok' ? 'Grok Bot now sends signals to members. The hourly engine stands down.' : 'The hourly engine sends signals again. Grok is back to shadow.');
    void load();
  };

  return (
    <section className={s.section} aria-labelledby="h-gen">
      <div className={s.sectionHead}>
        <h2 id="h-gen">Who sends signals to members</h2>
        <span>{g.changedAt ? `Since ${dateTime(g.changedAt)}` : 'The hourly engine, since launch'}</span>
      </div>
      <div className={s.genPick} role="radiogroup" aria-labelledby="h-gen">
        {GENERATORS.map(x => {
          const live = g.generator === x.id;
          const blocked = x.id === 'grok' && !g.grokConfigured;
          return (
            <button
              key={x.id}
              type="button"
              role="radio"
              aria-checked={live}
              className={s.genOption}
              disabled={!isOwner || live || blocked}
              onClick={() => setTarget(x.id)}
            >
              <span className={s.genIcon}>{x.icon}</span>
              <span className={s.genText}>
                <strong>
                  {x.name} {live ? <span className={s.livePill}>Live</span> : null}
                </strong>
                <span>{x.text}</span>
                {blocked ? <span className={s.bad}>Grok research isn&rsquo;t fully set up yet.</span> : null}
              </span>
            </button>
          );
        })}
      </div>
      <div className={s.genBar}>
        <span>Grok&rsquo;s shadow record against the agreed bar:</span>
        <ul>
          {checks.map(c => (
            <li key={c.label} data-ok={c.ok}>
              {c.label}: <b>{c.value}</b>
            </li>
          ))}
        </ul>
      </div>
      {!isOwner ? <p className={s.dim}>Only the Owner can switch the generator.</p> : null}

      <ReasonDialog
        open={target !== null}
        danger={target === 'grok' && !st.meetsBar}
        title={target === 'grok' ? 'Send Grok\u2019s signals to members?' : 'Switch back to the hourly engine?'}
        confirm={target === 'grok' ? 'Make Grok live' : 'Switch back'}
        body={
          target === 'grok' ? (
            <>
              <p>
                From the next Grok run, its most confident trade that passes the strategy rules, with confidence {''}
                at or above the minimum, is emailed and texted to members like any signal. The hourly engine stops publishing.
              </p>
              {!st.meetsBar ? (
                <p className={s.bad}>
                  Grok hasn&rsquo;t met the agreed bar yet ({st.closedTrades} closed shadow trades over {st.weeks} weeks
                  {st.avgR === null ? '' : `, average ${st.avgR} R`}).
                </p>
              ) : null}
            </>
          ) : (
            <p>The hourly engine publishes again from its next run. Grok keeps researching in shadow.</p>
          )
        }
        onDone={done}
      />
    </section>
  );
}

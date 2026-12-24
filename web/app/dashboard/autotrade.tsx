'use client';

import { ArrowRight, Check, Copy, Download, KeyRound, Plus, RefreshCw, Unplug } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { Dialog, Spinner } from '@/components/dialog';
import { AUTO_PAIRS, autoApi, EA_DOWNLOAD, EXECUTION_LABEL, type AutoSettings, type AutoState, type Execution, type TradingAccount } from '@/lib/autotrade';
import { ago, dateTime } from '@/lib/format';
import s from './dashboard.module.css';

type Toast = (t: string, k?: 'info' | 'error') => void;

/** The connection status of an account, from the EA's last check-in. */
function connection(a: TradingAccount): { tone: 'ok' | 'warn' | 'off'; text: string } {
  if (!a.lastSeenAt) return { tone: 'off', text: 'Waiting for the EA' };
  if (!a.online) return { tone: 'warn', text: `Offline, last seen ${ago(a.lastSeenAt)}` };
  return { tone: 'ok', text: 'Connected' };
}

const money = (v: number | null, ccy: string | null) =>
  v === null ? '—' : `${v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${ccy ?? ''}`.trim();

const summary = (x: AutoSettings) =>
  [
    x.sizing === 'risk' ? `${x.riskPct}% risk per trade` : `${x.lots} lots per trade`,
    `up to ${x.maxOpenTrades} open`,
    `stops for the day at −${x.maxDailyLossPct}%`,
    x.pairs.length === AUTO_PAIRS.length ? 'all pairs' : `${x.pairs.length} pair${x.pairs.length === 1 ? '' : 's'}`
  ].join(' · ');

export function AutoTradeTab({ premium, onUpgrade, toast }: { premium: boolean; onUpgrade: () => void; toast: Toast }) {
  const [d, setD] = useState<AutoState | null>(null);
  const [error, setError] = useState('');
  const [connectOpen, setConnectOpen] = useState(false);
  const [shownKey, setShownKey] = useState<{ label: string; key: string; fresh: boolean } | null>(null);
  const [consentFor, setConsentFor] = useState<TradingAccount | null>(null);
  const [removeFor, setRemoveFor] = useState<TradingAccount | null>(null);
  const [rotateFor, setRotateFor] = useState<TradingAccount | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await autoApi.state();
    if (r.ok) {
      setD(r);
      setError('');
    } else setError(r.message);
  }, []);

  useEffect(() => {
    void load();
    // the EA reports every 30 s: keep the page current while it is on screen
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => clearInterval(id);
  }, [load]);

  const replace = (a: TradingAccount) => setD(x => (x ? { ...x, accounts: x.accounts.map(y => (y.id === a.id ? a : y)) } : x));

  const toggle = async (a: TradingAccount, on: boolean) => {
    if (on && !a.consented) return setConsentFor(a);
    setBusy(`switch-${a.id}`);
    const r = await autoApi.update(a.id, { enabled: on });
    setBusy(null);
    if (!r.ok) return toast(r.message, 'error');
    replace(r.account);
    toast(on ? `Auto-trading is on for ${a.label}. New signals will be placed on it.` : `Auto-trading is off for ${a.label}. Open trades are left as they are.`);
  };

  if (!premium) {
    return (
      <section className={`${s.panel} ${s.autoUpsell}`} aria-labelledby="auto-up-h">
        <h2 id="auto-up-h">Let signals trade themselves</h2>
        <p>
          Connect your MetaTrader 5 account and Auralis places each signal for you, with your own lot size, pairs and daily loss limit.
          Your broker password never leaves your computer.
        </p>
        <button type="button" className="btn btn-primary" onClick={onUpgrade}>
          Upgrade to Premium <ArrowRight size={16} aria-hidden />
        </button>
      </section>
    );
  }

  if (!d) {
    return error ? (
      <div className={`${s.panel} ${s.empty}`} role="alert">
        <p>{error}</p>
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          <RefreshCw size={16} aria-hidden /> Try again
        </button>
      </div>
    ) : (
      <p className={s.autoLoading} role="status">
        <Spinner /> Loading your accounts…
      </p>
    );
  }

  const full = d.accounts.length >= d.maxAccounts;
  const labelOf = (id: string) => d.accounts.find(a => a.id === id)?.label ?? 'Disconnected account';

  return (
    <div className={s.auto}>
      {d.paused ? (
        <div className={s.notice} role="status">
          Auralis has paused auto-trading for everyone for now. No new trades are placed; open trades are left as they are.
        </div>
      ) : null}

      <section className={s.panel} aria-labelledby="acc-h">
        <div className={s.panelHead}>
          <h2 id="acc-h">Your accounts</h2>
          <button type="button" className="btn btn-secondary" onClick={() => setConnectOpen(true)} disabled={full} title={full ? `Up to ${d.maxAccounts} accounts` : undefined}>
            <Plus size={16} aria-hidden /> Connect an account
          </button>
        </div>
        {d.accounts.length ? (
          <ul className={s.acctList}>
            {d.accounts.map(a => {
              const c = connection(a);
              return (
                <li key={a.id} className={s.acct}>
                  <div className={s.acctHead}>
                    <div>
                      <strong className={s.acctName}>{a.label}</strong>
                      <span className={s.conn} data-tone={c.tone}>
                        {c.text}
                      </span>
                      {a.accountType ? (
                        <span className={s.acctType} data-real={a.accountType === 'real' ? '' : undefined}>
                          {a.accountType === 'real' ? 'Real money' : a.accountType === 'demo' ? 'Demo' : 'Contest'}
                        </span>
                      ) : null}
                    </div>
                    <div className={s.acctSwitch}>
                      <span id={`sw-${a.id}`}>Auto-trading</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={a.enabled}
                        aria-labelledby={`sw-${a.id}`}
                        className={s.switch}
                        disabled={busy === `switch-${a.id}`}
                        onClick={() => void toggle(a, !a.enabled)}
                      >
                        <span />
                      </button>
                    </div>
                  </div>
                  <dl className={s.acctFacts}>
                    <div>
                      <dt>Broker</dt>
                      <dd>{a.broker ? `${a.broker}${a.server ? `, ${a.server}` : ''}` : '—'}</dd>
                    </div>
                    <div>
                      <dt>Login</dt>
                      <dd>
                        <span className="num">{a.login ?? '—'}</span>
                        {a.locked ? <span className={s.acctLock}> · key locked to it</span> : null}
                      </dd>
                    </div>
                    <div>
                      <dt>Balance</dt>
                      <dd className="num">{money(a.balance, a.currency)}</dd>
                    </div>
                    <div>
                      <dt>EA key</dt>
                      <dd className="num">{a.keyPrefix}…</dd>
                    </div>
                  </dl>
                  <p className={s.acctRules}>{summary(a.settings)}</p>
                  {a.eaVersion && a.eaVersion !== d.eaVersion ? (
                    <p className={s.acctWarn}>
                      This EA is version {a.eaVersion}. <a href={EA_DOWNLOAD} download>Download version {d.eaVersion}</a>.
                    </p>
                  ) : null}
                  {a.refused ? (
                    <p className={s.acctWarn}>
                      Another MT5 account (login <span className="num">{a.refused.login}</span>
                      {a.refused.server ? `, ${a.refused.server}` : ''}) tried to use this key {ago(a.refused.at)} and was refused. Each
                      account needs its own key: connect it as a separate account, or make a new key to move this one there.
                    </p>
                  ) : null}
                  {!a.lastSeenAt ? (
                    <p className={s.acctWarn}>
                      Not connected yet. Follow the setup steps below and paste this account&rsquo;s key into the EA.
                    </p>
                  ) : null}
                  <div className={s.acctActions}>
                    <button type="button" className="btn btn-secondary" aria-expanded={editing === a.id} onClick={() => setEditing(editing === a.id ? null : a.id)}>
                      {editing === a.id ? 'Close settings' : 'Trade settings'}
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => setRotateFor(a)}>
                      <KeyRound size={16} aria-hidden /> New key
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => setRemoveFor(a)}>
                      <Unplug size={16} aria-hidden /> Disconnect
                    </button>
                  </div>
                  {editing === a.id ? (
                    <SettingsForm
                      account={a}
                      onSaved={next => {
                        replace(next);
                        setEditing(null);
                        toast(`Settings saved for ${a.label}. The EA picks them up within 30 seconds.`);
                      }}
                      toast={toast}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className={s.empty}>
            <p>
              No account connected yet. Connect your MetaTrader 5 account and every Premium signal is placed on it automatically, with your
              own size and limits. Start on a demo account until you are happy with how it trades.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => setConnectOpen(true)}>
              <Plus size={16} aria-hidden /> Connect an account
            </button>
          </div>
        )}
      </section>

      <SetupGuide apiUrl={d.apiUrl} open={!d.accounts.some(a => a.lastSeenAt)} />

      <section className={s.panel} aria-labelledby="act-h">
        <div className={s.panelHead}>
          <h2 id="act-h">Recent activity</h2>
          <button type="button" className="btn btn-ghost" onClick={() => void load()}>
            <RefreshCw size={16} aria-hidden /> Refresh
          </button>
        </div>
        {d.executions.length ? <Activity rows={d.executions} labelOf={labelOf} many={d.accounts.length > 1} /> : <p className={s.autoNone}>Nothing yet. Each signal and what your EA did with it will appear here.</p>}
      </section>

      <p className={s.autoRisk}>
        Auto-trading places real orders with your broker and can lose money, including more than one signal&rsquo;s risk if prices gap. Past
        results don&rsquo;t guarantee future ones. You stay responsible for your account; switch auto-trading off at any time.
      </p>

      <ConnectDialog
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        onDone={(account, key) => {
          setConnectOpen(false);
          setD(x => (x ? { ...x, accounts: [...x.accounts, account] } : x));
          setShownKey({ label: account.label, key, fresh: true });
        }}
        toast={toast}
      />
      <KeyDialog shown={shownKey} apiUrl={d.apiUrl} onClose={() => setShownKey(null)} />
      <ConsentDialog
        account={consentFor}
        onClose={() => setConsentFor(null)}
        onDone={a => {
          replace(a);
          setConsentFor(null);
          toast(`Auto-trading is on for ${a.label}. New signals will be placed on it.`);
        }}
        toast={toast}
      />

      <Dialog
        open={Boolean(rotateFor)}
        onClose={() => setRotateFor(null)}
        title="Make a new key?"
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRotateFor(null)}>
              Keep the current key
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy === 'rotate'}
              onClick={async () => {
                const a = rotateFor!;
                setBusy('rotate');
                const r = await autoApi.newKey(a.id);
                setBusy(null);
                setRotateFor(null);
                if (!r.ok) return toast(r.message, 'error');
                setShownKey({ label: a.label, key: r.key, fresh: false });
                void load();
              }}
            >
              {busy === 'rotate' ? <Spinner /> : null} Make a new key
            </button>
          </>
        }
      >
        <p>
          The current key stops working straight away, so the EA stops trading until you paste the new key into it. The new key locks to
          whichever MT5 account uses it first. Do this if you think someone else has your key, or to move this connection to another account.
        </p>
      </Dialog>

      <Dialog
        open={Boolean(removeFor)}
        onClose={() => setRemoveFor(null)}
        title={`Disconnect ${removeFor?.label ?? ''}?`}
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRemoveFor(null)}>
              Keep it
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy === 'remove'}
              onClick={async () => {
                const a = removeFor!;
                setBusy('remove');
                const r = await autoApi.disconnect(a.id);
                setBusy(null);
                setRemoveFor(null);
                if (!r.ok) return toast(r.message, 'error');
                toast(`${a.label} disconnected. Remove the EA from its chart in MetaTrader.`);
                void load();
              }}
            >
              {busy === 'remove' ? <Spinner /> : null} Disconnect
            </button>
          </>
        }
      >
        <p>Its key stops working and no new trades are placed. Trades already open stay open with their stop loss and take profit; manage them in MetaTrader.</p>
      </Dialog>
    </div>
  );
}

/* ---------------- settings ---------------- */

function SettingsForm({ account, onSaved, toast }: { account: TradingAccount; onSaved: (a: TradingAccount) => void; toast: Toast }) {
  const [v, setV] = useState<AutoSettings>(account.settings);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const uid = useId();
  const set = <K extends keyof AutoSettings>(k: K, value: AutoSettings[K]) => setV(x => ({ ...x, [k]: value }));
  const numIn = (k: 'riskPct' | 'lots' | 'maxOpenTrades' | 'maxDailyLossPct' | 'maxSlippagePips' | 'minConfidence', e: React.ChangeEvent<HTMLInputElement>) =>
    set(k, e.target.value === '' ? (NaN as never) : Number(e.target.value));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const problems = [
      !v.pairs.length && 'Pick at least one pair.',
      v.sizing === 'risk' && !(v.riskPct >= 0.1 && v.riskPct <= 2) && 'Risk per trade must be between 0.1% and 2%.',
      v.sizing === 'fixed' && !(v.lots >= 0.01 && v.lots <= 10) && 'Lots must be between 0.01 and 10.',
      !(Number.isInteger(v.maxOpenTrades) && v.maxOpenTrades >= 1 && v.maxOpenTrades <= 10) && 'Open trades must be a whole number from 1 to 10.',
      !(v.maxDailyLossPct >= 1 && v.maxDailyLossPct <= 20) && 'The daily loss limit must be between 1% and 20%.',
      !(v.maxSlippagePips >= 0.5 && v.maxSlippagePips <= 50) && 'Distance from the entry must be between 0.5 and 50 pips.',
      !(Number.isInteger(v.minConfidence) && v.minConfidence >= 0 && v.minConfidence <= 100) && 'Minimum confidence must be a whole number from 0 to 100.'
    ].filter(Boolean) as string[];
    if (problems.length) return setErr(problems[0]!);
    setErr('');
    setSaving(true);
    const r = await autoApi.update(account.id, { settings: v });
    setSaving(false);
    if (!r.ok) return toast(r.message, 'error');
    onSaved(r.account);
  };

  return (
    <form className={s.autoForm} onSubmit={save} noValidate aria-label={`Trade settings for ${account.label}`}>
      <fieldset className={s.autoGroup}>
        <legend>Trade size</legend>
        <div className={s.seg} role="radiogroup" aria-label="How to size each trade">
          <label>
            <input type="radio" name={`sizing${uid}`} checked={v.sizing === 'risk'} onChange={() => set('sizing', 'risk')} />
            <span>% of balance at risk</span>
          </label>
          <label>
            <input type="radio" name={`sizing${uid}`} checked={v.sizing === 'fixed'} onChange={() => set('sizing', 'fixed')} />
            <span>Fixed lots</span>
          </label>
        </div>
        {v.sizing === 'risk' ? (
          <div className="field">
            <label htmlFor={`risk${uid}`}>Risk per trade (%)</label>
            <input id={`risk${uid}`} className="input" type="number" inputMode="decimal" min={0.1} max={2} step={0.1} value={Number.isNaN(v.riskPct) ? '' : v.riskPct} onChange={e => numIn('riskPct', e)} />
            <span className="hint">What you lose if the stop loss is hit. 0.1% to 2%; most traders use 0.5% to 1%.</span>
          </div>
        ) : (
          <div className="field">
            <label htmlFor={`lots${uid}`}>Lots per trade</label>
            <input id={`lots${uid}`} className="input" type="number" inputMode="decimal" min={0.01} max={10} step={0.01} value={Number.isNaN(v.lots) ? '' : v.lots} onChange={e => numIn('lots', e)} />
            <span className="hint">The same size for every signal, whatever the stop loss distance.</span>
          </div>
        )}
      </fieldset>

      <fieldset className={s.autoGroup}>
        <legend>Limits</legend>
        <div className={s.autoRow}>
          <div className="field">
            <label htmlFor={`open${uid}`}>Most trades open at once</label>
            <input id={`open${uid}`} className="input" type="number" inputMode="numeric" min={1} max={10} step={1} value={Number.isNaN(v.maxOpenTrades) ? '' : v.maxOpenTrades} onChange={e => numIn('maxOpenTrades', e)} />
          </div>
          <div className="field">
            <label htmlFor={`loss${uid}`}>Stop for the day after losing (%)</label>
            <input id={`loss${uid}`} className="input" type="number" inputMode="decimal" min={1} max={20} step={0.5} value={Number.isNaN(v.maxDailyLossPct) ? '' : v.maxDailyLossPct} onChange={e => numIn('maxDailyLossPct', e)} />
          </div>
          <div className="field">
            <label htmlFor={`conf${uid}`}>Minimum confidence</label>
            <input id={`conf${uid}`} className="input" type="number" inputMode="numeric" min={0} max={100} step={1} value={Number.isNaN(v.minConfidence) ? '' : v.minConfidence} onChange={e => numIn('minConfidence', e)} />
          </div>
        </div>
      </fieldset>

      <fieldset className={s.autoGroup}>
        <legend>Entry</legend>
        <div className={s.seg} role="radiogroup" aria-label="When the price has moved away from the entry">
          <label>
            <input type="radio" name={`entry${uid}`} checked={v.entry === 'pending'} onChange={() => set('entry', 'pending')} />
            <span>Wait for the entry price</span>
          </label>
          <label>
            <input type="radio" name={`entry${uid}`} checked={v.entry === 'market'} onChange={() => set('entry', 'market')} />
            <span>Only trade near the entry</span>
          </label>
        </div>
        <div className="field">
          <label htmlFor={`slip${uid}`}>Near the entry means within (pips)</label>
          <input id={`slip${uid}`} className="input" type="number" inputMode="decimal" min={0.5} max={50} step={0.5} value={Number.isNaN(v.maxSlippagePips) ? '' : v.maxSlippagePips} onChange={e => numIn('maxSlippagePips', e)} />
          <span className="hint">
            {v.entry === 'pending'
              ? 'Close to the entry it buys or sells at once; further away it places a pending order at the entry that lasts 24 hours.'
              : 'Close to the entry it buys or sells at once; further away it skips the signal.'}
          </span>
        </div>
      </fieldset>

      <fieldset className={s.autoGroup}>
        <legend>Pairs</legend>
        <div className={s.pairGrid}>
          {AUTO_PAIRS.map(p => (
            <label key={p}>
              <input
                type="checkbox"
                checked={v.pairs.includes(p)}
                onChange={e => set('pairs', e.target.checked ? [...v.pairs, p] : v.pairs.filter(x => x !== p))}
              />
              {p}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className={s.autoGroup}>
        <legend>Managing trades</legend>
        <label className={s.check}>
          <input type="checkbox" checked={v.breakeven} onChange={e => set('breakeven', e.target.checked)} />
          <span>
            <strong>Protect profits</strong>
            <span>Move the stop loss to the entry once a trade is halfway to its take profit.</span>
          </span>
        </label>
        <label className={s.check}>
          <input type="checkbox" checked={v.closeOnSignalEnd} onChange={e => set('closeOnSignalEnd', e.target.checked)} />
          <span>
            <strong>Close when Auralis ends a signal</strong>
            <span>If a signal is cancelled or expires, close its trade. Pending orders are always deleted when their signal ends.</span>
          </span>
        </label>
      </fieldset>

      {err ? (
        <p className="form-error" role="alert">
          {err}
        </p>
      ) : null}
      <div className={s.autoFormActions}>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? <Spinner /> : null} Save settings
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setV(account.settings)} disabled={saving}>
          Undo changes
        </button>
      </div>
    </form>
  );
}

/* ---------------- setup ---------------- */

function SetupGuide({ apiUrl, open }: { apiUrl: string; open: boolean }) {
  return (
    <details className={`${s.panel} ${s.guide}`} open={open}>
      <summary>
        <h2>Set up the Auralis EA in MetaTrader 5</h2>
      </summary>
      <ol className={s.steps}>
        <li>
          <strong>Download the EA</strong> and open it in MetaTrader 5: <em>File › Open Data Folder</em>, then put it in <em>MQL5 › Experts</em>.
          Double-click it in MetaEditor and press <em>Compile</em>.
          <a className={`btn btn-secondary ${s.dl}`} href={EA_DOWNLOAD} download>
            <Download size={16} aria-hidden /> AuralisAutoTrader.mq5
          </a>
        </li>
        <li>
          <strong>Allow Auralis to be reached:</strong> <em>Tools › Options › Expert Advisors</em>, tick <em>Allow WebRequest for listed URL</em> and
          add <code>{apiUrl || 'https://auralis.thetradinghouracademy.live'}</code>.
        </li>
        <li>
          <strong>Attach it to one chart</strong> (any pair, any timeframe) and paste your account&rsquo;s EA key in the <em>Inputs</em> tab. One
          chart is enough: it trades every pair.
        </li>
        <li>
          <strong>Turn on Algo Trading</strong> in the toolbar. The chart shows &ldquo;Connected&rdquo; and this page shows the account within 30 seconds.
        </li>
        <li>
          <strong>Keep MetaTrader running.</strong> Trades are only placed while it is open, so use a computer that stays on or a VPS (many brokers
          offer one free).
        </li>
      </ol>
    </details>
  );
}

/* ---------------- activity ---------------- */

function Activity({ rows, labelOf, many }: { rows: Execution[]; labelOf: (id: string) => string; many: boolean }) {
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <thead>
          <tr>
            <th scope="col">Signal</th>
            {many ? <th scope="col">Account</th> : null}
            <th scope="col">What happened</th>
            <th scope="col" className={s.r}>
              Lots
            </th>
            <th scope="col" className={s.r}>
              Result
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(x => (
            <tr key={x.id}>
              <td>
                {x.direction ? <span className={`dir dir-${x.direction}`}>{x.direction}</span> : null} {x.pair}
                <small className={s.sub}>{dateTime(x.at)}</small>
              </td>
              {many ? <td>{labelOf(x.accountId)}</td> : null}
              <td className={s.what}>
                <span className={s.exec} data-status={x.status}>
                  {EXECUTION_LABEL[x.status]}
                </span>
                {x.reason ? <small className={s.sub}>{x.reason}</small> : null}
              </td>
              <td className={`${s.r} num`}>{x.lots ?? '—'}</td>
              <td className={`${s.r} num`} data-sign={x.profit === null ? undefined : x.profit >= 0 ? 'up' : 'down'}>
                {x.profit === null ? '—' : `${x.profit > 0 ? '+' : ''}${x.profit.toFixed(2)}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- dialogs ---------------- */

function ConnectDialog({ open, onClose, onDone, toast }: { open: boolean; onClose: () => void; onDone: (a: TradingAccount, key: string) => void; toast: Toast }) {
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (open) {
      setLabel('');
      setErr('');
    }
  }, [open]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return setErr('Give the account a name, e.g. "Exness demo".');
    setBusy(true);
    const r = await autoApi.connect(label.trim());
    setBusy(false);
    if (!r.ok) return toast(r.message, 'error');
    onDone(r.account, r.key);
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Connect a MetaTrader 5 account"
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="connect-form" className="btn btn-primary" disabled={busy}>
            {busy ? <Spinner /> : null} Get my EA key
          </button>
        </>
      }
    >
      <form id="connect-form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="acct-label">Name for this account</label>
          <input
            id="acct-label"
            className="input"
            maxLength={40}
            placeholder="Exness demo"
            value={label}
            onChange={e => setLabel(e.target.value)}
            aria-invalid={Boolean(err)}
            aria-describedby="acct-label-hint"
          />
          <span id="acct-label-hint" className="hint" style={err ? { color: 'var(--sell)' } : undefined}>
            {err || 'Only you see it. You never give Auralis your broker login or password.'}
          </span>
        </div>
      </form>
    </Dialog>
  );
}

function KeyDialog({ shown, apiUrl, onClose }: { shown: { label: string; key: string; fresh: boolean } | null; apiUrl: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [shown]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shown!.key);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Dialog
      open={Boolean(shown)}
      onClose={onClose}
      title={shown?.fresh ? `${shown.label} is ready to connect` : `New key for ${shown?.label ?? ''}`}
      actions={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          I&rsquo;ve copied the key
        </button>
      }
    >
      <p>Paste this key into the EA&rsquo;s Inputs. It is shown only now: if you lose it, make a new one.</p>
      <div className={s.keyBox}>
        <code>{shown?.key}</code>
        <button type="button" className="btn btn-secondary" onClick={() => void copy()}>
          {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="muted">
        Keep it private: anyone with the key can receive this account&rsquo;s signals. In MetaTrader, also allow WebRequest for{' '}
        <code>{apiUrl || 'https://auralis.thetradinghouracademy.live'}</code>. Auto-trading starts once you switch it on here.
      </p>
    </Dialog>
  );
}

function ConsentDialog({ account, onClose, onDone, toast }: { account: TradingAccount | null; onClose: () => void; onDone: (a: TradingAccount) => void; toast: Toast }) {
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setAgree(false), [account]);
  const real = account?.accountType === 'real';
  return (
    <Dialog
      open={Boolean(account)}
      onClose={onClose}
      title="Before auto-trading starts"
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Not now
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!agree || busy}
            onClick={async () => {
              setBusy(true);
              const r = await autoApi.update(account!.id, { enabled: true, consent: true });
              setBusy(false);
              if (!r.ok) return toast(r.message, 'error');
              onDone(r.account);
            }}
          >
            {busy ? <Spinner /> : null} Switch on auto-trading
          </button>
        </>
      }
    >
      <ul className={s.consentList}>
        <li>Each new signal is placed on {account?.label ?? 'this account'} without asking you first, using your trade settings.</li>
        <li>Trading forex can lose money, and a trade can lose more than planned if prices gap past the stop loss. Past results don&rsquo;t guarantee future ones.</li>
        <li>Trades are placed only while MetaTrader is open with the EA running and Algo Trading on.</li>
        <li>You can switch auto-trading off here at any time. Trades already open are not closed for you.</li>
      </ul>
      {real ? <p className={s.acctWarn}>This is a real-money account. Consider a demo account first.</p> : null}
      <label className={s.check}>
        <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />
        <span>
          <strong>I understand and accept these risks</strong>
        </span>
      </label>
    </Dialog>
  );
}

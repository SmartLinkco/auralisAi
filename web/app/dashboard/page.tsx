'use client';

import { ArrowRight, Calculator, Check, ChevronLeft, ChevronRight, FlaskConical, History, LayoutGrid, LogOut, Settings, Lightbulb, X, Zap } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ThemeToggle } from '@/components/chrome';
import { Dialog, PaymentMethod, Spinner } from '@/components/dialog';
import { CopyLevels, ExnessButton, NextCheck, SizeCalc } from '@/components/interactive';
import { api, startCheckout, type Billing, type Me, type PayMethod, type Signal } from '@/lib/api';
import { ORDER_LABEL, ORDER_STATE_LABEL, PRICE, RESULT_LABEL, ago, date, dateTime, ghs, price, tipParts, validPhone } from '@/lib/format';
import { logout, storeMe, useMe } from '@/lib/session';
import { AutoTradeTab } from './autotrade';
import s from './dashboard.module.css';
import { ResearchTab } from './research';

type Tab = 'signals' | 'history' | 'research' | 'auto' | 'settings';
type Toast = { id: number; text: string; kind: 'info' | 'error' };

const TABS: Tab[] = ['signals', 'history', 'research', 'auto', 'settings'];
/** The tab named in the address (#history), so refresh, links and Back keep the member's place. */
const tabFromHash = (): Tab => {
  const h = typeof window === 'undefined' ? '' : window.location.hash.slice(1);
  return (TABS as string[]).includes(h) ? (h as Tab) : 'signals';
};

const DAY_MS = 864e5;

export default function DashboardPage() {
  const { me, state, refresh, setMe } = useMe();
  const [tab, setTabState] = useState<Tab>('signals');
  useEffect(() => {
    setTabState(tabFromHash());
    const sync = () => setTabState(tabFromHash());
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const setTab = useCallback((t: Tab) => {
    setTabState(t);
    const next = t === 'signals' ? window.location.pathname + window.location.search : `#${t}`;
    if (next !== window.location.hash) history.pushState(null, '', next);
    window.scrollTo({ top: 0 });
  }, []);
  const [signals, setSignals] = useState<Signal[] | null>(null);
  const [signalsError, setSignalsError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeBilling, setUpgradeBilling] = useState<Billing>('monthly');
  const [confirming, setConfirming] = useState(false);

  const toast = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts(t => [...t, { id, text, kind }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 6000);
  }, []);

  useEffect(() => {
    if (state === 'out') window.location.href = '/login';
  }, [state]);

  const loadSignals = useCallback(async () => {
    const r = await api.signals(50);
    if (r.ok) {
      setSignals(r.signals);
      setSignalsError('');
    } else setSignalsError(r.message);
  }, []);

  useEffect(() => {
    if (state === 'in') void loadSignals();
  }, [state, loadSignals]);

  // Signals arrive at five past the hour: refresh every few minutes while the dashboard is on screen.
  useEffect(() => {
    if (state !== 'in') return;
    const id = setInterval(() => {
      if (!document.hidden) void loadSignals();
    }, 4 * 60_000);
    const back = () => {
      if (!document.hidden) void loadSignals();
    };
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', back);
    };
  }, [state, loadSignals]);

  // Tell the member when a refresh brings a signal they haven't seen.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!signals) return;
    const ids = signals.filter(x => x.type === 'signal').map(x => x.id);
    if (seen.current) {
      const fresh = signals.find(x => x.type === 'signal' && !seen.current!.has(x.id));
      if (fresh) {
        toast(`New signal: ${fresh.direction ?? ''} ${fresh.pair ?? ''}`.trim() + '.');
        setSelected(fresh.id);
      }
    }
    seen.current = new Set(ids);
  }, [signals, toast]);

  // Arriving from pricing (?upgrade=annual) or back from Paystack (?payment=processing).
  useEffect(() => {
    if (state !== 'in' || !me) return;
    const p = new URLSearchParams(window.location.search);
    const up = p.get('upgrade');
    if (up === 'monthly' || up === 'annual') {
      setUpgradeBilling(up);
      setUpgradeOpen(true);
      history.replaceState(null, '', '/dashboard' + window.location.hash);
    }
    if (p.get('payment') === 'processing') {
      history.replaceState(null, '', '/dashboard' + window.location.hash);
      void waitForPayment(me);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  /** Premium starts when Paystack's webhook confirms the payment, usually within seconds. */
  const waitForPayment = async (before: Me) => {
    setConfirming(true);
    const was = before.subscription?.expiresAt ?? null;
    for (let i = 0; i < 24; i++) {
      await new Promise(r => setTimeout(r, 5000));
      const now = await refresh();
      if (now?.plan === 'premium' && now.subscription?.expiresAt !== was) {
        setConfirming(false);
        toast(before.plan === 'premium' ? `Premium extended to ${date(now.subscription!.expiresAt)}.` : 'Welcome to Premium. Every signal now comes to you by SMS and email.');
        void loadSignals();
        return;
      }
    }
    setConfirming(false);
    toast('Your payment is still being confirmed. Refresh in a few minutes, or email support@thetradinghouracademy.live if Premium does not appear.', 'error');
  };

  const trades = useMemo(() => (signals ?? []).filter(x => x.type === 'signal'), [signals]);
  const open = trades.filter(x => !x.result && x.status === 'live');
  const closed = trades.filter(x => x.result);
  const tips = (signals ?? []).filter(x => x.type === 'tip');
  const current = open.find(x => x.id === selected) ?? open[0] ?? null;
  const usdJpy = trades.find(x => x.pair === 'USD/JPY')?.entry ?? undefined;

  if (!me) {
    return (
      <div className={s.loading} aria-busy="true">
        <Spinner /> <span>Loading your dashboard…</span>
      </div>
    );
  }

  const premium = me.plan === 'premium';
  const sub = me.subscription;
  const nonRenewingPremium = premium && sub && !sub.renews;
  const first = me.user.name.split(' ')[0] || 'there';
  // Premium that won't renew by itself, ending within 3 days: say so above every tab.
  const leftMs = nonRenewingPremium && sub?.expiresAt ? new Date(sub.expiresAt).getTime() - Date.now() : null;
  const endingSoon = leftMs !== null && leftMs > 0 && leftMs <= 3 * DAY_MS;
  const endsWhen = leftMs === null ? '' : leftMs < DAY_MS ? 'within a day' : `in ${Math.ceil(leftMs / DAY_MS)} days`;

  const NAV: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
    { id: 'signals', label: 'Signals', icon: <LayoutGrid size={17} aria-hidden /> },
    { id: 'history', label: 'History', icon: <History size={17} aria-hidden /> },
    { id: 'research', label: 'Research', icon: <FlaskConical size={17} aria-hidden /> },
    { id: 'auto', label: 'Auto-trade', icon: <Zap size={17} aria-hidden /> },
    { id: 'settings', label: 'Settings', icon: <Settings size={17} aria-hidden /> }
  ];

  return (
    <div className={s.app}>
      <aside className={s.side}>
        <Link className="brand" href="/">
          <img src="/auralis.png" alt="" width={28} height={28} />
          Auralis AI
        </Link>
        <nav className={s.nav} aria-label="Dashboard">
          {NAV.map(n => (
            <button key={n.id} type="button" aria-current={tab === n.id ? 'page' : undefined} onClick={() => setTab(n.id)}>
              {n.icon} {n.label}
            </button>
          ))}
        </nav>
        <div className={s.sideFoot}>
          <div className={s.planBox}>
            <span className={s.planName}>{premium ? 'Premium' : 'Free plan'}</span>
            {premium && sub?.expiresAt ? (
              <span className="muted">
                {sub.renews ? 'Renews' : 'Until'} {date(sub.expiresAt)}
              </span>
            ) : (
              <span className="muted">First signal of each day</span>
            )}
            {!premium || nonRenewingPremium ? (
              <button type="button" className="btn btn-primary btn-block" onClick={() => setUpgradeOpen(true)}>
                {premium ? 'Extend Premium' : 'Upgrade'}
              </button>
            ) : null}
          </div>
          <div className={s.sideRow}>
            <ThemeToggle />
            <button type="button" className="btn btn-ghost" onClick={() => void logout()}>
              <LogOut size={16} aria-hidden /> Log out
            </button>
          </div>
        </div>
      </aside>

      <main id="main" className={s.main}>
        <header className={s.head}>
          <div>
            <h1>{tab === 'signals' ? `Hello, ${first}` : NAV.find(n => n.id === tab)!.label}</h1>
            <p className="muted">
              {tab === 'signals'
                ? premium
                  ? 'Every signal, as soon as it passes the checks.'
                  : 'Your free plan includes the first signal of each day (UTC).'
                : tab === 'history'
                  ? 'Closed signals, with results recorded from real prices.'
                  : tab === 'research'
                    ? 'Setups our analysis tracks against real prices, without sending them as signals.'
                    : tab === 'auto'
                      ? 'Signals placed on your MetaTrader 5 account, with your size and limits.'
                      : 'Your account, notifications and plan.'}
            </p>
            {tab === 'signals' ? <NextCheck className={s.nextCheck} /> : null}
          </div>
        </header>

        {endingSoon ? (
          <div className={s.renewal} role="status">
            <p>
              Your Premium ends {endsWhen}, on {date(sub!.expiresAt)}, and won&rsquo;t renew by itself. Extend now and the new period is
              added to the time you have left.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => setUpgradeOpen(true)}>
              Extend Premium
            </button>
          </div>
        ) : null}

        {confirming ? (
          <div className={s.notice} role="status">
            <Spinner /> Payment received. Confirming with Paystack; this usually takes a few seconds.
          </div>
        ) : null}

        {tab === 'signals' ? (
          <SignalsTab
            premium={premium}
            open={open}
            current={current}
            tips={tips}
            loading={signals === null && !signalsError}
            error={signalsError}
            onRetry={loadSignals}
            onSelect={setSelected}
            onUpgrade={() => setUpgradeOpen(true)}
            usdJpy={usdJpy}
          />
        ) : null}
        {tab === 'research' ? <ResearchTab premium={premium} onUpgrade={() => setUpgradeOpen(true)} /> : null}
        {tab === 'auto' ? <AutoTradeTab premium={premium} onUpgrade={() => setUpgradeOpen(true)} toast={toast} /> : null}
        {tab === 'history' ? <HistoryTab closed={closed} loading={signals === null && !signalsError} error={signalsError} premium={premium} /> : null}
        {tab === 'settings' ? (
          <SettingsTab
            me={me}
            onChange={m => {
              storeMe(m);
              setMe(m);
            }}
            onUpgrade={() => setUpgradeOpen(true)}
            refresh={refresh}
            toast={toast}
          />
        ) : null}
      </main>

      <nav className={s.tabbar} aria-label="Dashboard">
        {NAV.map(n => (
          <button key={n.id} type="button" aria-current={tab === n.id ? 'page' : undefined} onClick={() => setTab(n.id)}>
            {n.icon}
            <span>{n.label}</span>
          </button>
        ))}
      </nav>

      <UpgradeDialog
        open={upgradeOpen}
        extending={Boolean(premium)}
        expiresAt={sub?.expiresAt ?? null}
        initialBilling={upgradeBilling}
        onClose={() => setUpgradeOpen(false)}
        toast={toast}
      />

      <div className="toast-region" aria-live="polite">
        {toasts.map(t => (
          <div key={t.id} className={`toast ${t.kind === 'error' ? 'toast-error' : ''}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- Signals ---------------- */

function SignalsTab(p: {
  premium: boolean;
  open: Signal[];
  current: Signal | null;
  tips: Signal[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onSelect: (id: string) => void;
  onUpgrade: () => void;
  usdJpy?: number;
}) {
  if (p.loading) return <Skeleton />;
  if (p.error) return <ErrorState text={p.error} onRetry={p.onRetry} />;
  return (
    <div className={s.signalsGrid}>
      <section className={s.panel} aria-labelledby="open-h">
        <div className={s.panelHead}>
          <h2 id="open-h">Open signals</h2>
          <span className="muted">{p.open.length}</span>
        </div>
        {p.open.length ? (
          <ul className={s.list}>
            {p.open.map(x => (
              <li key={x.id}>
                <button type="button" className={s.row} aria-pressed={p.current?.id === x.id} onClick={() => p.onSelect(x.id)}>
                  <span className={`dir dir-${x.direction}`}>{x.direction}</span>
                  <span className={s.rowPair}>{x.pair}</span>
                  <span className={`num ${s.rowEntry}`}>{price(x.pair, x.entry)}</span>
                  <span className={s.rowTime}>{ago(x.timestamp)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className={s.empty}>
            <p>
              <strong>No open signals right now.</strong>
            </p>
            <p className="muted">
              New setups are checked five minutes past every hour while the market is open (Sunday 22:00 to Friday 21:00 UTC). Some
              days have several signals, some none.
            </p>
          </div>
        )}
        {!p.premium ? (
          <div className={s.upsell}>
            <p>Free shows the first signal of each day. Premium sends every signal by SMS and email.</p>
            <button type="button" className="btn btn-secondary" onClick={p.onUpgrade}>
              Upgrade, GHS {ghs(PRICE.monthly)}/month
            </button>
          </div>
        ) : null}
      </section>

      <section className={s.panel} aria-live="polite" aria-label="Signal detail">
        {p.current ? <SignalDetail key={p.current.id} x={p.current} usdJpy={p.usdJpy} /> : <div className={s.empty}><p className="muted">Select a signal to see its levels.</p></div>}
      </section>

      {/* after the signal: what a member needs first is the trade, then where to place it */}
      <BrokerCard />
      {p.tips.length ? <TipsPanel tips={p.tips} /> : null}
    </div>
  );
}

/** Trading tips: the newest first, one at a time, its points as a checklist. */
function TipsPanel({ tips }: { tips: Signal[] }) {
  const [i, setI] = useState(0);
  const t = tips[i] ?? tips[0]!;
  const { intro, points } = tipParts(t.insight);
  const go = (d: number) => setI(n => (n + d + tips.length) % tips.length);
  return (
    <section className={`${s.panel} ${s.tips}`} aria-labelledby="tips-h" aria-roledescription="carousel">
      <div className={s.tipsHead}>
        <h2 id="tips-h">
          <span className={s.tipIcon} aria-hidden>
            <Lightbulb size={16} />
          </span>
          Trading tip
        </h2>
        {tips.length > 1 ? (
          <div className={s.tipNav}>
            <span className="muted num" aria-live="polite">
              {i + 1} / {tips.length}
            </span>
            <button type="button" className="icon-btn" aria-label="Previous tip" onClick={() => go(-1)}>
              <ChevronLeft size={18} aria-hidden />
            </button>
            <button type="button" className="icon-btn" aria-label="Next tip" onClick={() => go(1)}>
              <ChevronRight size={18} aria-hidden />
            </button>
          </div>
        ) : null}
      </div>
      <div key={t.id} className={`${s.tipBody} ${points.length ? '' : s.tipSingle}`}>
        <div className={s.tipLead}>
          <h3>{t.title ?? 'Trading tip'}</h3>
          <p>{intro}</p>
          <span className="muted">{date(t.timestamp)}</span>
        </div>
        {points.length ? (
          <ul className={s.tipPoints}>
            {points.map(pt => (
              <li key={pt}>
                <Check size={16} aria-hidden />
                <span>{pt}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

/** Until the member says they have one: where to open a trading account. */
function BrokerCard() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    try {
      setShow(localStorage.getItem('hasBroker') !== '1');
    } catch {
      setShow(true);
    }
  }, []);
  if (!show) return null;
  const done = () => {
    try {
      localStorage.setItem('hasBroker', '1');
    } catch {
      /* private mode */
    }
    setShow(false);
  };
  return (
    <section className={s.broker} aria-labelledby="broker-h">
      <img src="/exness.jpg" alt="" width={84} height={52} className={s.brokerLogo} />
      <div className={s.brokerText}>
        <h2 id="broker-h">Open your trading account</h2>
        <p>
          You place each signal at your own broker. We recommend Exness: free to open, with a demo account to practise on.
        </p>
      </div>
      <div className={s.brokerActions}>
        <ExnessButton label="Create a free account" size="md" />
        <button type="button" className="btn btn-ghost" onClick={done}>
          I already have one
        </button>
      </div>
      <button type="button" className={`icon-btn ${s.brokerClose}`} aria-label="Hide" onClick={done}>
        <X size={16} aria-hidden />
      </button>
    </section>
  );
}

/** The order's status, with time-based expiry applied in the browser between hourly checks. */
function useOrder(x: Signal) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  if (!x.order || !x.validUntil) return null;
  const late = now >= Date.parse(x.validUntil) && (x.order.state === 'valid' || x.order.state === 'waiting');
  return late
    ? { state: 'invalid' as const, text: 'No longer valid: its time ran out before the entry was reached. Don’t place it.' }
    : x.order;
}

function SignalDetail({ x, usdJpy }: { x: Signal; usdJpy?: number }) {
  const order = useOrder(x);
  const placeable = !order || order.state === 'valid' || order.state === 'waiting';
  const lv =
    x.pair && x.direction && x.entry !== null && x.stopLoss !== null && x.takeProfit !== null
      ? { pair: x.pair, direction: x.direction, entry: x.entry, stopLoss: x.stopLoss, takeProfit: x.takeProfit }
      : null;
  return (
    <div className={s.detail}>
      <div className={s.detailHead}>
        <span className={`dir dir-${x.direction}`}>{x.direction}</span>
        <h2>{x.pair}</h2>
        {order ? (
          <span className={`pill ${order.state === 'valid' ? 'pill-live' : ''} ${s.orderPill}`} data-state={order.state}>
            {ORDER_STATE_LABEL[order.state]}
          </span>
        ) : (
          <span className="pill pill-live">Open</span>
        )}
      </div>
      <p className="muted">Sent {dateTime(x.timestamp)}</p>
      {order && x.orderType ? (
        <div className={s.order} data-state={order.state} role="status">
          <dl>
            <div>
              <dt>How to place it</dt>
              <dd>
                {ORDER_LABEL[x.orderType]}
                {x.orderType === 'market' ? '' : <> at <span className="num">{price(x.pair, x.entry)}</span></>}
              </dd>
            </div>
            <div>
              <dt>Valid until</dt>
              <dd>{dateTime(x.validUntil)}</dd>
            </div>
          </dl>
          <p>
            {order.text}
            {x.checkedAt ? <span className={s.orderChecked}> Price checked {dateTime(x.checkedAt).split(', ').at(-1)}.</span> : null}
          </p>
        </div>
      ) : null}
      <dl className={s.levels}>
        <div>
          <dt>Entry</dt>
          <dd className="num">{price(x.pair, x.entry)}</dd>
        </div>
        <div>
          <dt>Stop loss</dt>
          <dd className={`num ${s.sl}`}>{price(x.pair, x.stopLoss)}</dd>
        </div>
        <div>
          <dt>Take profit</dt>
          <dd className={`num ${s.tp}`}>{price(x.pair, x.takeProfit)}</dd>
        </div>
        <div>
          <dt>Risk : reward</dt>
          <dd className="num">{x.riskReward ? `1 : ${x.riskReward}` : '—'}</dd>
        </div>
      </dl>
      {x.confidence !== null ? (
        <div className={s.conf}>
          <div>
            <span>Confidence</span>
            <span className="num">{x.confidence}%</span>
          </div>
          <div className={s.bar}>
            <span style={{ width: `${x.confidence}%` }} />
          </div>
        </div>
      ) : null}
      {x.insight ? (
        <div className={s.insight}>
          <h3>Why this setup</h3>
          <p>{x.insight}</p>
        </div>
      ) : null}
      {lv ? (
        <>
          <div className={s.actions}>
            {placeable ? <ExnessButton label="Place it at Exness" size="md" /> : null}
            <CopyLevels x={lv} />
          </div>
          <details className={s.sizer}>
            <summary>
              <Calculator size={16} aria-hidden /> Size this trade
            </summary>
            <SizeCalc x={lv} usdJpyHint={usdJpy} compact />
          </details>
        </>
      ) : null}
      <p className={s.risk}>
        Not financial advice. Size the trade so the stop loss costs no more than you can afford to lose.{' '}
        <Link href="/how-to-trade">How to place this trade</Link>
      </p>
    </div>
  );
}

/* ---------------- History ---------------- */

function HistoryTab({ closed, loading, error, premium }: { closed: Signal[]; loading: boolean; error: string; premium: boolean }) {
  if (loading) return <Skeleton />;
  if (error) return <ErrorState text={error} />;
  if (!closed.length)
    return (
      <div className={`${s.panel} ${s.empty}`}>
        <p>
          <strong>No closed signals yet.</strong>
        </p>
        <p className="muted">
          When a signal reaches its stop loss or take profit, the result and pips appear here. A signal still open after five days is
          marked expired; one whose entry price isn&rsquo;t reached while it is valid is marked not filled; one that reaches its take
          profit or stop loss before its entry is cancelled. {premium ? '' : 'Free accounts see the result of the signals included in their plan.'}
        </p>
      </div>
    );
  return <HistoryTable closed={closed} />;
}

const RESULTS = [
  ['all', 'All'],
  ['tp_hit', 'Take profit'],
  ['sl_hit', 'Stop loss'],
  ['expired', 'Expired'],
  ['not_filled', 'Not filled'],
  ['cancelled', 'Cancelled']
] as const;

function HistoryTable({ closed }: { closed: Signal[] }) {
  const [pair, setPair] = useState('all');
  const [result, setResult] = useState<(typeof RESULTS)[number][0]>('all');
  const pairs = useMemo(() => [...new Set(closed.map(x => x.pair))].sort(), [closed]);
  const rows = closed.filter(x => (pair === 'all' || x.pair === pair) && (result === 'all' || x.result === result));
  const pips = rows.reduce((t, x) => t + (x.pips ?? 0), 0);
  return (
    <div className={s.historyWrap}>
      <div className={s.filters}>
        <div className={s.chips} role="radiogroup" aria-label="Result">
          {RESULTS.map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={result === k} onClick={() => setResult(k)}>
              {label}
            </button>
          ))}
        </div>
        <label className={s.pairPick}>
          <span className="sr-only">Pair</span>
          <select className="input" value={pair} onChange={e => setPair(e.target.value)}>
            <option value="all">All pairs</option>
            {pairs.map(p => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <p className={s.filterSum} aria-live="polite">
          <span className="num">{rows.length}</span> {rows.length === 1 ? 'signal' : 'signals'} ·{' '}
          <span className={`num ${pips > 0 ? s.tp : pips < 0 ? s.sl : ''}`}>
            {pips > 0 ? '+' : ''}
            {Math.round(pips * 10) / 10} pips
          </span>
        </p>
      </div>
    <div className={`${s.panel} ${s.tableWrap}`}>
      <table className={s.table}>
        <caption className="sr-only">Closed signals</caption>
        <thead>
          <tr>
            <th scope="col">Sent</th>
            <th scope="col">Signal</th>
            <th scope="col" className={s.r}>Entry</th>
            <th scope="col" className={s.r}>Stop loss</th>
            <th scope="col" className={s.r}>Take profit</th>
            <th scope="col">Result</th>
            <th scope="col" className={s.r}>Pips</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(x => (
            <tr key={x.id}>
              <td className="muted">{dateTime(x.timestamp)}</td>
              <td>
                <span className={`dir dir-${x.direction}`}>{x.direction}</span> <strong>{x.pair}</strong>
              </td>
              <td className={`num ${s.r}`}>{price(x.pair, x.entry)}</td>
              <td className={`num ${s.r}`}>{price(x.pair, x.stopLoss)}</td>
              <td className={`num ${s.r}`}>{price(x.pair, x.takeProfit)}</td>
              <td>
                <span className={`${s.result} ${s[`res_${x.result}`] ?? ''}`}>{RESULT_LABEL[x.result!] ?? x.result}</span>
              </td>
              <td className={`num ${s.r} ${x.pips !== null && x.pips > 0 ? s.tp : x.pips !== null && x.pips < 0 ? s.sl : ''}`}>
                {x.pips === null ? '—' : `${x.pips > 0 ? '+' : ''}${x.pips}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length ? <p className={`muted ${s.noRows}`}>No closed signals match these filters.</p> : null}
    </div>
    </div>
  );
}

/* ---------------- Settings ---------------- */

function SettingsTab({
  me,
  onChange,
  onUpgrade,
  refresh,
  toast
}: {
  me: Me;
  onChange: (m: Me) => void;
  onUpgrade: () => void;
  refresh: () => Promise<Me | null>;
  toast: (t: string, k?: 'info' | 'error') => void;
}) {
  const [phone, setPhone] = useState(me.user.phone ?? '');
  const [phoneErr, setPhoneErr] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const premium = me.plan === 'premium';
  const sub = me.subscription;

  const save = async (key: string, prefs: Parameters<typeof api.preferences>[0]) => {
    setSaving(key);
    const r = await api.preferences(prefs);
    setSaving(null);
    if (!r.ok) {
      toast(r.message, 'error');
      return false;
    }
    const next = await refresh();
    if (next) onChange(next);
    return true;
  };

  const savePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = phone.trim();
    if (v && !validPhone(v)) return setPhoneErr('Enter a Ghana mobile number, e.g. 024 123 4567.');
    setPhoneErr('');
    if (await save('phone', { phone: v || null })) toast(v ? 'Mobile number saved.' : 'Mobile number removed.');
  };

  const cancel = async () => {
    setBusy(true);
    const r = await api.cancel();
    setBusy(false);
    setCancelOpen(false);
    if (!r.ok) return toast(r.message, 'error');
    toast(`Renewal cancelled. You keep Premium until ${date(r.accessUntil)}.`);
    const next = await refresh();
    if (next) onChange(next);
  };

  const remove = async () => {
    setBusy(true);
    const r = await api.deleteAccount();
    if (!r.ok) {
      setBusy(false);
      return toast(r.message, 'error');
    }
    storeMe(null);
    window.location.href = '/';
  };

  return (
    <div className={s.settings}>
      <section className={s.panel}>
        <h2 className={s.secTitle}>Account</h2>
        <dl className={s.facts}>
          <div>
            <dt>Name</dt>
            <dd>{me.user.name || '—'}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{me.user.email}</dd>
          </div>
          <div>
            <dt>Member since</dt>
            <dd>{date(me.user.createdAt)}</dd>
          </div>
        </dl>
      </section>

      <section className={s.panel}>
        <h2 className={s.secTitle}>Notifications</h2>
        <div className={s.prefRow}>
          <div>
            <strong id="pref-email">Signals by email</strong>
            <p className="muted">{premium ? 'Every signal.' : 'The first signal of each day.'}</p>
          </div>
          <Switch
            labelledBy="pref-email"
            checked={me.user.signalEmails}
            busy={saving === 'email'}
            onChange={v => void save('email', { signalEmails: v })}
          />
        </div>
        <div className={s.prefRow}>
          <div>
            <strong id="pref-sms">Signals by SMS</strong>
            <p className="muted">
              {premium ? (me.user.phone ? `To ${me.user.phone}.` : 'Add your mobile number below.') : 'Premium only.'}
            </p>
          </div>
          <Switch
            labelledBy="pref-sms"
            checked={me.user.signalSms}
            disabled={!premium}
            busy={saving === 'sms'}
            onChange={v => void save('sms', { signalSms: v })}
          />
        </div>
        <form className={s.phoneForm} onSubmit={savePhone} noValidate>
          <div className="field">
            <label htmlFor="phone">Mobile number</label>
            <input
              id="phone"
              className="input"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="024 123 4567"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              aria-invalid={Boolean(phoneErr)}
              aria-describedby={phoneErr ? 'phone-err' : 'phone-hint'}
            />
            {phoneErr ? (
              <span id="phone-err" className="hint" style={{ color: 'var(--sell)' }}>
                {phoneErr}
              </span>
            ) : (
              <span id="phone-hint" className="hint">
                Ghana mobile numbers. Leave empty and save to remove it.
              </span>
            )}
          </div>
          <button className="btn btn-secondary" disabled={saving === 'phone'}>
            {saving === 'phone' ? <Spinner /> : null} Save number
          </button>
        </form>
      </section>

      <section className={s.panel}>
        <h2 className={s.secTitle}>Plan</h2>
        {premium && sub ? (
          <>
            <p>
              <strong>Premium{sub.billing ? `, ${sub.billing}` : ''}.</strong>{' '}
              {sub.renews
                ? `Renews automatically on ${date(sub.expiresAt)} by card.`
                : sub.status === 'cancelled'
                  ? `Cancelled. Premium runs until ${date(sub.expiresAt)}, then you move to the free plan.`
                  : `Runs until ${date(sub.expiresAt)} and won't renew automatically.`}
            </p>
            <div className={s.planActions}>
              {!sub.renews ? (
                <button type="button" className="btn btn-primary" onClick={onUpgrade}>
                  Extend Premium
                </button>
              ) : (
                <button type="button" className="btn btn-secondary" onClick={() => setCancelOpen(true)}>
                  Cancel renewal
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <p>
              <strong>Free plan.</strong> The first signal of each day by email, plus tips.
            </p>
            <div className={s.planActions}>
              <button type="button" className="btn btn-primary" onClick={onUpgrade}>
                Upgrade to Premium <ArrowRight size={16} aria-hidden />
              </button>
            </div>
          </>
        )}
      </section>

      <section className={`${s.panel} ${s.danger}`}>
        <h2 className={s.secTitle}>Delete account</h2>
        <p className="muted">
          Removes your name, email and phone number and logs you out everywhere. Any card renewal is stopped first. Payment records
          are kept for accounting.
        </p>
        <div className={s.planActions}>
          <button type="button" className="btn btn-secondary" onClick={() => setDeleteOpen(true)}>
            Delete my account
          </button>
        </div>
      </section>

      <Dialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Cancel your renewal?"
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setCancelOpen(false)}>
              Keep Premium
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void cancel()} disabled={busy}>
              {busy ? <Spinner /> : null} Cancel renewal
            </button>
          </>
        }
      >
        <p>
          Your card won&rsquo;t be charged again. You keep Premium until {date(sub?.expiresAt ?? null)}, then move to the free plan. You can
          subscribe again any time.
        </p>
      </Dialog>

      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete your account?"
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDeleteOpen(false)}>
              Keep my account
            </button>
            <button type="button" className="btn btn-danger" onClick={() => void remove()} disabled={busy}>
              {busy ? <Spinner /> : null} Delete permanently
            </button>
          </>
        }
      >
        <p>This can&rsquo;t be undone. Your name, email and phone number are removed and you&rsquo;re logged out on every device.</p>
        {premium ? <p className="muted">Premium time you&rsquo;ve paid for is lost.</p> : null}
      </Dialog>
    </div>
  );
}

function Switch(p: { labelledBy: string; checked: boolean; disabled?: boolean; busy?: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={p.checked}
      aria-labelledby={p.labelledBy}
      disabled={p.disabled || p.busy}
      className={s.switch}
      onClick={() => p.onChange(!p.checked)}
    >
      <span />
    </button>
  );
}

/* ---------------- Upgrade / extend ---------------- */

function UpgradeDialog(p: {
  open: boolean;
  extending: boolean;
  expiresAt: string | null;
  initialBilling: Billing;
  onClose: () => void;
  toast: (t: string, k?: 'info' | 'error') => void;
}) {
  const [billing, setBilling] = useState<Billing>(p.initialBilling);
  const [method, setMethod] = useState<PayMethod>('mobile_money');
  const [busy, setBusy] = useState(false);
  useEffect(() => setBilling(p.initialBilling), [p.initialBilling, p.open]);
  const pay = async () => {
    setBusy(true);
    const err = await startCheckout(billing, method);
    if (err) {
      setBusy(false);
      p.toast(err, 'error');
    }
  };
  return (
    <Dialog
      open={p.open}
      onClose={p.onClose}
      title={p.extending ? 'Extend Premium' : 'Upgrade to Premium'}
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={p.onClose}>
            Not now
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void pay()} disabled={busy}>
            {busy ? <Spinner /> : null} Pay GHS {ghs(PRICE[billing])} with Paystack
          </button>
        </>
      }
    >
      <p className="muted">
        {p.extending
          ? `The new period is added to the time you have left${p.expiresAt ? ` (until ${date(p.expiresAt)})` : ''}.`
          : 'Every signal as soon as it passes the checks, by SMS and email.'}
      </p>
      <fieldset className="choices">
        <legend>Billing</legend>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          {(['monthly', 'annual'] as const).map(b => (
            <label key={b} className="choice">
              <input type="radio" name="up-billing" checked={billing === b} onChange={() => setBilling(b)} />
              <span>
                <strong>{b === 'monthly' ? 'Monthly' : 'Annual'}</strong>
                <span>
                  <span className="num">GHS {ghs(PRICE[b])}</span>
                  {b === 'annual' ? ' · save 20%' : ''}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <PaymentMethod name="up-method" billing={billing} value={method} onChange={setMethod} />
    </Dialog>
  );
}

/* ---------------- States ---------------- */

function Skeleton() {
  return (
    <div className={s.signalsGrid} aria-busy="true" aria-label="Loading">
      <div className={`${s.panel} ${s.skel}`} />
      <div className={`${s.panel} ${s.skel}`} />
    </div>
  );
}

function ErrorState({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className={`${s.panel} ${s.empty}`} role="alert">
      <p>
        <strong>Signals couldn&rsquo;t load.</strong>
      </p>
      <p className="muted">{text}</p>
      {onRetry ? (
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

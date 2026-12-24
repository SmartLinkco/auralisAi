'use client';

import { BarChart3, Bot, Zap, ChevronDown, ChevronRight, LayoutGrid, LineChart, LogOut, RefreshCw, Search, Send, SlidersHorizontal, Users, UserCog } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ThemeToggle } from '@/components/chrome';
import { Dialog, Spinner } from '@/components/dialog';
import {
  actionLabel,
  adminApi,
  ROLE_HINTS,
  ROLE_NAMES,
  type AdminMe,
  type AdminRow,
  type JobRun,
  type MemberRow,
  type Overview,
  type Role
} from '@/lib/admin';
import type { Result } from '@/lib/api';
import { ago, date, ghs } from '@/lib/format';
import { marketOpen } from '@/lib/trading';
import s from './admin.module.css';
import { MemberView } from './member';
import { PublishView } from './publish';
import { AutotradeView } from './autotrade';
import { GrokView } from './grok';
import { StrategyView, TrackRecordView } from './strategy';
import type { Act } from './shared';
import { OUTCOME_TEXT, SignalsView } from './signals';

type Section = 'overview' | 'members' | 'signals' | 'publish' | 'strategy' | 'record' | 'grok' | 'autotrade' | 'team';
type Toast = { id: number; text: string; kind: 'info' | 'error' };

/** Menu order, by group: Monitor, then Signals, then People. */
const SECTIONS: Section[] = ['overview', 'record', 'signals', 'publish', 'strategy', 'grok', 'autotrade', 'members', 'team'];

export default function AdminPage() {
  const [me, setMe] = useState<AdminMe | null>(null);
  const [section, setSectionState] = useState<Section>('overview');
  // The section lives in the address (#members), so refresh, links and Back keep the admin's place.
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1) as Section;
      setSectionState(SECTIONS.includes(h) ? h : 'overview');
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  const setSection = useCallback((next: Section) => {
    setSectionState(next);
    const url = next === 'overview' ? window.location.pathname : `#${next}`;
    if (`#${next}` !== window.location.hash) history.pushState(null, '', url);
  }, []);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [stepUp, setStepUp] = useState<{ resolve: (ok: boolean) => void } | null>(null);

  const toLogin = () => void (window.location.href = '/admin/login');

  useEffect(() => {
    void adminApi.me().then(r => (r.ok && r.stage === 'in' ? setMe(r) : toLogin()));
  }, []);

  const toast = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts(t => [...t, { id, text, kind }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 6000);
  }, []);

  /**
   * Runs an admin action. A 401 sends you to log in; "step_up_required" asks for a fresh
   * authenticator code and retries once.
   */
  const act = useCallback(
    async <T,>(fn: () => Promise<Result<T>>): Promise<Result<T>> => {
      let r = await fn();
      if (!r.ok && r.error === 'step_up_required') {
        const confirmed = await new Promise<boolean>(resolve => setStepUp({ resolve }));
        setStepUp(null);
        if (!confirmed) return r;
        r = await fn();
      }
      if (!r.ok && r.status === 401) toLogin();
      else if (!r.ok) toast(r.message, 'error');
      return r;
    },
    [toast]
  );

  if (!me) {
    return (
      <div className={s.loading} role="status">
        <Spinner /> Loading the admin…
      </div>
    );
  }

  const role = me.admin.role;
  const nav: Array<{ id: Section; label: string; icon: React.ReactNode; roles: Role[]; group: string }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutGrid size={18} aria-hidden />, roles: ['owner', 'support', 'analyst', 'finance', 'viewer'], group: 'Monitor' },
    { id: 'members', label: 'Members', icon: <Users size={18} aria-hidden />, roles: ['owner', 'support', 'finance', 'viewer'], group: 'People' },
    { id: 'signals', label: 'Signals', icon: <LineChart size={18} aria-hidden />, roles: ['owner', 'analyst', 'viewer'], group: 'Signals' },
    { id: 'publish', label: 'Publish', icon: <Send size={18} aria-hidden />, roles: ['owner', 'analyst'], group: 'Signals' },
    { id: 'strategy', label: 'Strategy', icon: <SlidersHorizontal size={18} aria-hidden />, roles: ['owner', 'analyst', 'viewer'], group: 'Signals' },
    { id: 'record', label: 'Track record', icon: <BarChart3 size={18} aria-hidden />, roles: ['owner', 'analyst', 'finance', 'viewer'], group: 'Monitor' },
    { id: 'grok', label: 'Grok research', icon: <Bot size={18} aria-hidden />, roles: ['owner', 'analyst', 'viewer'], group: 'Signals' },
    { id: 'autotrade', label: 'Auto-trading', icon: <Zap size={18} aria-hidden />, roles: ['owner', 'support', 'analyst', 'viewer'], group: 'Signals' },
    { id: 'team', label: 'Team', icon: <UserCog size={18} aria-hidden />, roles: ['owner'], group: 'People' }
  ];
  const visible = nav.filter(n => n.roles.includes(role)).sort((a, b) => SECTIONS.indexOf(a.id) - SECTIONS.indexOf(b.id));
  // a linked section this role can't open falls back to the overview
  const current: Section = visible.some(n => n.id === section) ? section : 'overview';
  const groups = [...new Set(visible.map(n => n.group))].map(name => ({ name, items: visible.filter(n => n.group === name) }));

  return (
    <div className={s.app}>
      <aside className={s.side} data-open={menu}>
        <a className="brand" href="/admin">
          <img src="/auralis.png" alt="" width={28} height={28} />
          <span className={s.brandText}>
            Auralis AI<span className={s.tag}>Admin</span>
          </span>
        </a>
        <button
          type="button"
          className={s.menuBtn}
          aria-expanded={menu}
          aria-controls="admin-menu"
          onClick={() => setMenu(!menu)}
        >
          {visible.find(n => n.id === current)?.label ?? 'Menu'}
          <ChevronDown size={16} aria-hidden />
        </button>
        <div id="admin-menu" className={s.menuPanel}>
        <nav className={s.nav} aria-label="Admin">
          {groups.map(group => (
            <div key={group.name} className={s.navGroup} role="group" aria-labelledby={`nav-${group.name}`}>
              <span id={`nav-${group.name}`} className={s.navLabel}>
                {group.name}
              </span>
              {group.items.map(n => (
                <button
                  key={n.id}
                  type="button"
                  aria-current={current === n.id ? 'page' : undefined}
                  onClick={() => {
                    setSection(n.id);
                    setMenu(false);
                    window.scrollTo({ top: 0 });
                  }}
                >
                  {n.icon}
                  {n.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className={s.who}>
          <strong title={me.admin.email}>{me.admin.name || me.admin.email}</strong>
          <span>{ROLE_NAMES[role]}</span>
          <div className={s.row} style={{ gap: 6, alignItems: 'center' }}>
            <ThemeToggle />
            <button
              type="button"
              className="btn btn-ghost"
              aria-label="Log out"
              onClick={() => void adminApi.logout().then(toLogin)}
            >
              <LogOut size={16} aria-hidden /> Log out
            </button>
          </div>
        </div>
        </div>
      </aside>
      {menu ? <div className={s.scrim} aria-hidden onClick={() => setMenu(false)} /> : null}

      <main id="main" className={s.main}>
        {current === 'overview' ? <OverviewView role={role} act={act} /> : null}
        {current === 'members' ? <MembersView act={act} role={role} toast={toast} /> : null}
        {current === 'signals' ? <SignalsView act={act} role={role} toast={toast} /> : null}
        {current === 'strategy' ? <StrategyView act={act} role={role} toast={toast} /> : null}
        {current === 'record' ? <TrackRecordView act={act} /> : null}
        {current === 'grok' ? <GrokView act={act} role={role} /> : null}
        {current === 'autotrade' ? <AutotradeView act={act} role={role} toast={toast} /> : null}
        {current === 'publish' && (role === 'owner' || role === 'analyst') ? <PublishView act={act} toast={toast} /> : null}
        {current === 'team' && role === 'owner' ? <TeamView me={me} act={act} toast={toast} /> : null}
      </main>

      <StepUpDialog
        open={Boolean(stepUp)}
        onDone={ok => stepUp?.resolve(ok)}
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


/* ---------- step-up ---------- */

function StepUpDialog({ open, onDone }: { open: boolean; onDone: (ok: boolean) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setCode('');
    setError('');
    setTimeout(() => ref.current?.focus(), 50);
  }, [open]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code your app shows.');
    setBusy(true);
    const r = await adminApi.stepUp(code);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    onDone(true);
  };

  return (
    <Dialog
      open={open}
      onClose={() => onDone(false)}
      title="Confirm it's you"
      actions={
        <>
          <button type="button" className="btn btn-secondary" onClick={() => onDone(false)}>
            Cancel
          </button>
          <button type="submit" form="step-up" className="btn btn-primary" disabled={busy}>
            {busy ? <Spinner /> : null} Confirm
          </button>
        </>
      }
    >
      <form id="step-up" onSubmit={submit} noValidate style={{ display: 'grid', gap: 'var(--s-4)' }}>
        <p className="muted">Changes to the team, money, broadcasts and the strategy need a fresh code from your authenticator app.</p>
        <div className="field">
          <label htmlFor="step-code">Authenticator code</label>
          <input
            ref={ref}
            id="step-code"
            className="input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={e => setCode(e.target.value.replace(/\D/g, ''))}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'step-error' : undefined}
            style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.2em' }}
          />
        </div>
        {error ? (
          <p id="step-error" className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

/* ---------- overview ---------- */


type Tone = 'ok' | 'warn' | 'bad' | 'info';

function jobLine(run: JobRun | null, everyMinutes: number, onlyWhenOpen: boolean): { text: string; tone: Tone } {
  if (!run) return { text: 'No runs recorded yet', tone: 'warn' };
  const late = Date.now() - new Date(run.at).getTime() > (everyMinutes + 15) * 60_000;
  const failed = run.details?.outcome === 'failed';
  const tone: Tone = failed ? 'bad' : late && (!onlyWhenOpen || marketOpen(new Date())) ? 'warn' : 'ok';
  const outcome = typeof run.details?.outcome === 'string' ? OUTCOME_TEXT[run.details.outcome] ?? String(run.details.outcome) : 'Ran';
  return { text: `${outcome} · ${ago(run.at)}`, tone };
}

function OverviewView({ role, act }: { role: Role; act: Act }) {
  const [data, setData] = useState<Overview | null>(null);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    const r = await act(() => adminApi.overview());
    setBusy(false);
    if (r.ok) {
      setData(r);
      setLoadedAt(new Date());
    }
  }, [act]);

  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 120_000);
    return () => clearInterval(t);
  }, [load]);

  if (!data) {
    return (
      <p className={s.empty} role="status">
        <Spinner /> Loading…
      </p>
    );
  }

  const r30 = data.signals.last30d;
  const closed = (r30.tp_hit?.count ?? 0) + (r30.sl_hit?.count ?? 0);
  const winRate = closed ? Math.round(((r30.tp_hit?.count ?? 0) / closed) * 100) : null;
  const pips = Object.values(r30).reduce((a, x) => a + (x?.pips ?? 0), 0);
  const signalJob = jobLine(data.jobs.signalJob, 60, true);
  const tracker = jobLine(data.jobs.outcomeTracker, 60, false);

  return (
    <>
      <div className={s.head}>
        <div>
          <h1>Overview</h1>
          <p>{loadedAt ? `Updated ${loadedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}, refreshes every 2 minutes.` : null}</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void load()} disabled={busy}>
          {busy ? <Spinner /> : <RefreshCw size={16} aria-hidden />} Refresh
        </button>
      </div>

      <ul className={s.status} aria-label="System status">
        {[
          { label: 'Sending signals', value: data.generator === 'grok' ? 'Grok Bot' : 'Hourly engine', hint: 'Change it in Strategy', tone: 'info' as Tone },
          { label: 'Signal job', value: signalJob.text, hint: data.generator === 'grok' ? 'Stands down while Grok sends signals' : 'Runs at :05 while the market is open', tone: signalJob.tone },
          { label: 'Outcome tracker', value: tracker.text, hint: 'Scores open signals at :35', tone: tracker.tone },
          { label: 'Card renewals', value: `${data.problems.failedRenewals7d} failed in 7 days`, hint: 'Paystack subscriptions', tone: (data.problems.failedRenewals7d ? 'warn' : 'ok') as Tone },
          { label: 'Paystack webhooks', value: `${data.problems.webhookErrors24h} errors in 24 h`, hint: 'Payment confirmations', tone: (data.problems.webhookErrors24h ? 'bad' : 'ok') as Tone }
        ].map(x => (
          <li key={x.label} data-tone={x.tone}>
            <span className={s.statusLabel}>{x.label}</span>
            <strong>{x.value}</strong>
            <small>{x.hint}</small>
          </li>
        ))}
      </ul>

      <div className={s.split}>
        <section className={s.section} aria-labelledby="h-members">
          <h2 id="h-members">Members</h2>
          <dl className={s.figures}>
            <div className={s.figure}>
              <dd>{data.members.total.toLocaleString('en-GH')}</dd>
              <dt>Active accounts</dt>
              <small>{data.members.new7d} new in 7 days</small>
            </div>
            <div className={s.figure}>
              <dd className={s.accentNum}>{data.members.premium.toLocaleString('en-GH')}</dd>
              <dt>Premium now</dt>
              <small>{data.members.total ? Math.round((data.members.premium / data.members.total) * 100) : 0}% of accounts</small>
            </div>
            <div className={s.figure}>
              <dd>{data.members.free.toLocaleString('en-GH')}</dd>
              <dt>Free</dt>
            </div>
          </dl>
        </section>

        <section className={s.section} aria-labelledby="h-signals">
          <div className={s.sectionHead}>
            <h2 id="h-signals">Signals</h2>
            <span>Results over 30 days</span>
          </div>
          <dl className={s.figures}>
            <div className={s.figure}>
              <dd>{data.signals.today}</dd>
              <dt>Sent today</dt>
              <small>{data.signals.open} open now</small>
            </div>
            <div className={s.figure}>
              <dd>{winRate === null ? '—' : `${winRate}%`}</dd>
              <dt>Take profit rate</dt>
              <small>
                {r30.tp_hit?.count ?? 0} TP · {r30.sl_hit?.count ?? 0} SL · {r30.expired?.count ?? 0} expired
                {r30.not_filled?.count ? ` · ${r30.not_filled.count} not filled` : ''}
                {r30.cancelled?.count ? ` · ${r30.cancelled.count} cancelled before the entry` : ''}
              </small>
            </div>
            <div className={s.figure}>
              <dd className={pips > 0 ? s.ok : pips < 0 ? s.bad : undefined}>
                {pips > 0 ? '+' : ''}
                {Math.round(pips * 10) / 10}
              </dd>
              <dt>Net pips</dt>
              <small>{data.signals.checksWithoutSignalToday} checks found nothing today</small>
            </div>
          </dl>
        </section>
      </div>

      {data.money ? (
        <section className={s.section} aria-labelledby="h-money">
          <div className={s.sectionHead}>
            <h2 id="h-money">Revenue</h2>
            <span>Successful GHS payments</span>
          </div>
          <div className={s.revenue}>
            <dl className={s.figures}>
              <div className={s.figure}>
                <dd>GHS {ghs(data.money.monthGhs)}</dd>
                <dt>This month</dt>
                <small>{data.money.monthPayments} payments</small>
              </div>
              <div className={s.figure}>
                <dd>GHS {ghs(data.money.last30Ghs)}</dd>
                <dt>Last 30 days</dt>
              </div>
            </dl>
            <RevenueBars byDay={data.money.byDay} />
          </div>
        </section>
      ) : null}

      {role === 'owner' ? (
        <section className={s.section} aria-labelledby="h-activity">
          <div className={s.sectionHead}>
            <h2 id="h-activity">Team activity</h2>
            <span>Last 10 admin actions</span>
          </div>
          {data.activity.length ? (
            <ul className={s.list}>
              {data.activity.map((a, i) => (
                <li key={i}>
                  <span>
                    {actionLabel(a.action)} <span className="muted">by {a.email}</span>
                  </span>
                  <time dateTime={a.at}>{ago(a.at)}</time>
                </li>
              ))}
            </ul>
          ) : (
            <p className={s.empty}>No admin actions yet.</p>
          )}
        </section>
      ) : null}
    </>
  );
}

function RevenueBars({ byDay }: { byDay: Array<{ day: string; ghs: number }> }) {
  const map = new Map(byDay.map(d => [d.day, d.ghs]));
  const days = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(Date.now() - (29 - i) * 864e5);
    const key = d.toISOString().slice(0, 10);
    return { key, ghs: map.get(key) ?? 0 };
  });
  const max = Math.max(1, ...days.map(d => d.ghs));
  const total = days.reduce((a, d) => a + d.ghs, 0);
  return (
    <figure style={{ display: 'grid', gap: 6, margin: 0 }}>
      <div className={s.bars} role="img" aria-label={`Revenue by day over the last 30 days, GHS ${ghs(total)} in total`}>
        {days.map(d => (
          <span key={d.key} data-zero={d.ghs === 0} style={{ height: `${(d.ghs / max) * 100}%` }} title={`${d.key}: GHS ${ghs(d.ghs)}`} />
        ))}
      </div>
      <figcaption className={s.barsAxis}>
        <span>{date(days[0]!.key)}</span>
        <span>Today</span>
      </figcaption>
    </figure>
  );
}

/* ---------- members ---------- */

function MembersView({ act, role, toast }: { act: Act; role: Role; toast: (t: string, k?: 'info' | 'error') => void }) {
  const [open, setOpen] = useState<string | null>(null);
  if (open) return <MemberView id={open} role={role} act={act} toast={toast} onBack={() => setOpen(null)} />;
  return <MemberSearch act={act} onOpen={setOpen} />;
}

// search, filter and scroll position survive opening a member and coming back
let lastQuery = '';
let lastPlan: MemberPlan = 'all';

type MemberPlan = 'all' | 'premium' | 'free' | 'suspended';
const PLAN_LABEL: Record<MemberPlan, string> = { all: 'All', premium: 'Premium', free: 'Free', suspended: 'Suspended' };

function MemberSearch({ act, onOpen }: { act: Act; onOpen: (id: string) => void }) {
  const [q, setQ] = useState(lastQuery);
  const [plan, setPlan] = useState<MemberPlan>(lastPlan);
  const [rows, setRows] = useState<MemberRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const req = useRef(0);

  useEffect(() => ref.current?.focus(), []);

  // the whole list on arrival; typing narrows it (after a short pause)
  useEffect(() => {
    lastQuery = q;
    lastPlan = plan;
    const id = ++req.current;
    const t = setTimeout(
      async () => {
        setBusy(true);
        const r = await act(() => adminApi.members(q.trim(), plan, 0));
        if (id !== req.current) return;
        setBusy(false);
        if (r.ok) {
          setRows(r.members);
          setTotal(r.total);
        }
      },
      rows === null ? 0 : 250
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, plan, act]);

  const loadMore = async () => {
    if (!rows) return;
    setMore(true);
    const r = await act(() => adminApi.members(q.trim(), plan, rows.length));
    setMore(false);
    if (r.ok) {
      setRows([...rows, ...r.members.filter(m => !rows.some(x => x.id === m.id))]);
      setTotal(r.total);
    }
  };

  const term = q.trim();
  return (
    <>
      <div className={s.head}>
        <div>
          <h1>Members</h1>
          <p>Everyone who has signed up, newest first. Search by email, name or phone number.</p>
        </div>
      </div>
      <div className={s.memberTools}>
        <form className={s.search} role="search" onSubmit={e => e.preventDefault()}>
          <label htmlFor="member-q" className="sr-only">
            Search members
          </label>
          <input
            ref={ref}
            id="member-q"
            className="input"
            type="search"
            placeholder="Email, name or phone"
            value={q}
            onChange={e => setQ(e.target.value)}
            autoComplete="off"
          />
          {busy ? <Spinner /> : <Search size={18} aria-hidden style={{ alignSelf: 'center', color: 'var(--ink-3)' }} />}
        </form>
        <div className={s.segmented} role="radiogroup" aria-label="Plan">
          {(Object.keys(PLAN_LABEL) as MemberPlan[]).map(p => (
            <button key={p} type="button" role="radio" aria-checked={plan === p} onClick={() => setPlan(p)}>
              {PLAN_LABEL[p]}
            </button>
          ))}
        </div>
      </div>

      {rows === null ? (
        <p className={s.empty} role="status">
          <Spinner /> Loading members…
        </p>
      ) : rows.length === 0 ? (
        <p className={s.empty}>
          {term ? <>No {plan === 'all' ? '' : `${PLAN_LABEL[plan].toLowerCase()} `}members match &ldquo;{term}&rdquo;.</> : `No ${plan === 'all' ? '' : `${PLAN_LABEL[plan].toLowerCase()} `}members yet.`}
        </p>
      ) : (
        <>
          <p className={s.memberCount} role="status">
            {total === rows.length ? `${total} member${total === 1 ? '' : 's'}` : `Showing ${rows.length} of ${total} members`}
            {term ? <> matching &ldquo;{term}&rdquo;</> : null}
          </p>
          <div className={s.tableWrap}>
            <table className={`${s.table} ${s.stack}`}>
              <caption className="sr-only">Members{term ? ` matching ${term}` : ''}</caption>
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  <th scope="col">Phone</th>
                  <th scope="col">Plan</th>
                  <th scope="col">Joined</th>
                  <th scope="col">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(m => (
                  <tr key={m.id} className={s.clickRow} onClick={() => onOpen(m.id)}>
                    <td>
                      <button type="button" className={s.rowLink} onClick={() => onOpen(m.id)}>
                        {m.name || m.email}
                      </button>
                      <small>{m.email}</small>
                    </td>
                    <td className={s.mono} data-label="Phone">
                      {m.phone ?? '—'}
                    </td>
                    <td data-label="Plan">
                      {m.status === 'suspended' ? (
                        <span className={s.bad}>Suspended</span>
                      ) : m.premium ? (
                        <>
                          Premium<small>until {date(m.expiresAt)}</small>
                        </>
                      ) : (
                        'Free'
                      )}
                    </td>
                    <td data-label="Joined">{date(m.createdAt)}</td>
                    <td className={s.chev}>
                      <ChevronRight size={18} aria-hidden />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length < total ? (
            <div className={s.moreRow}>
              <button type="button" className="btn btn-secondary" onClick={() => void loadMore()} disabled={more}>
                {more ? <Spinner /> : null} Show {Math.min(50, total - rows.length)} more
              </button>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

/* ---------- team ---------- */

function TeamView({ me, act, toast }: { me: AdminMe; act: Act; toast: (t: string, k?: 'info' | 'error') => void }) {
  const [rows, setRows] = useState<AdminRow[] | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('support');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmReset, setConfirmReset] = useState<AdminRow | null>(null);

  const load = useCallback(async () => {
    const r = await act(() => adminApi.admins());
    if (r.ok) setRows(r.admins);
  }, [act]);

  useEffect(() => void load(), [load]);

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setError('Enter their email address.');
    setBusy(true);
    const r = await act(() => adminApi.invite(email.trim(), role));
    setBusy(false);
    if (!r.ok) return;
    toast(`Invited ${email.trim()} as ${ROLE_NAMES[role]}. They've been emailed.`);
    setEmail('');
    void load();
  };

  const change = async (a: AdminRow, c: { role?: Role; status?: 'active' | 'disabled' }) => {
    const r = await act(() => adminApi.changeAdmin(a.id, c));
    if (r.ok) toast(c.role ? `${a.email} is now ${ROLE_NAMES[c.role]}.` : c.status === 'disabled' ? `${a.email} can no longer log in.` : `${a.email} is enabled.`);
    void load();
  };

  const reset = async () => {
    const a = confirmReset!;
    setConfirmReset(null);
    const r = await act(() => adminApi.resetAuthenticator(a.id));
    if (r.ok) toast(`${a.email} will set up a new authenticator at their next login.`);
    void load();
  };

  const status = (a: AdminRow) =>
    a.status === 'disabled' ? <span className={s.bad}>Disabled</span> : a.status === 'invited' ? <span className={s.warnTxt}>Invited</span> : <span className={s.ok}>Active</span>;

  return (
    <>
      <div className={s.head}>
        <div>
          <h1>Team</h1>
          <p>Who can use the admin, and what each person can do. Changes need a fresh authenticator code.</p>
        </div>
      </div>

      <form className={s.inviteForm} onSubmit={invite} noValidate>
        <div className="field">
          <label htmlFor="inv-email">Invite by email</label>
          <input
            id="inv-email"
            className="input"
            type="email"
            autoComplete="off"
            value={email}
            onChange={e => setEmail(e.target.value)}
            aria-describedby="inv-hint"
            aria-invalid={Boolean(error)}
          />
        </div>
        <div className="field">
          <label htmlFor="inv-role">Role</label>
          <select id="inv-role" className="input" value={role} onChange={e => setRole(e.target.value as Role)}>
            {(['support', 'analyst', 'finance', 'viewer', 'owner'] as Role[]).map(r => (
              <option key={r} value={r}>
                {ROLE_NAMES[r]}
              </option>
            ))}
          </select>
        </div>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? <Spinner /> : null} Invite
        </button>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <p id="inv-hint" className="muted" style={{ fontSize: '0.8125rem' }}>
          They need a free Auralis account with this email first. {ROLE_HINTS[role]}
        </p>
      </form>

      {rows === null ? (
        <p className={s.empty} role="status">
          <Spinner /> Loading the team…
        </p>
      ) : (
        <div className={s.tableWrap}>
          <table className={`${s.table} ${s.stack} ${s.stack2}`}>
            <caption className="sr-only">Admin team</caption>
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Role</th>
                <th scope="col">Status</th>
                <th scope="col">Last login</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(a => {
                const self = a.id === me.admin.id;
                return (
                  <tr key={a.id}>
                    <td>
                      {a.name || a.email}
                      {self ? <span className="muted"> (you)</span> : null}
                      <small>{a.email}</small>
                    </td>
                    <td data-label="Role">
                      {self ? (
                        ROLE_NAMES[a.role]
                      ) : (
                        <select
                          className="input"
                          aria-label={`Role for ${a.email}`}
                          value={a.role}
                          onChange={e => void change(a, { role: e.target.value as Role })}
                        >
                          {(Object.keys(ROLE_NAMES) as Role[]).map(r => (
                            <option key={r} value={r}>
                              {ROLE_NAMES[r]}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td data-label="Status">
                      {status(a)}
                      <small>{a.authenticator ? 'Authenticator set up' : 'No authenticator yet'}</small>
                    </td>
                    <td data-label="Last login">{a.lastLoginAt ? ago(a.lastLoginAt) : 'Never'}</td>
                    <td className={s.wide}>
                      {self ? null : (
                        <div className={s.actions}>
                          {a.authenticator ? (
                            <button type="button" className="btn btn-ghost" onClick={() => setConfirmReset(a)}>
                              Reset authenticator
                            </button>
                          ) : null}
                          {a.status === 'disabled' ? (
                            <button type="button" className="btn btn-secondary" onClick={() => void change(a, { status: 'active' })}>
                              Enable
                            </button>
                          ) : (
                            <button type="button" className="btn btn-secondary" onClick={() => void change(a, { status: 'disabled' })}>
                              Disable
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <section className={s.section} aria-labelledby="h-roles">
        <h2 id="h-roles">What each role can do</h2>
        <div className={s.roleHelp}>
          {(Object.keys(ROLE_NAMES) as Role[]).map(r => (
            <div key={r}>
              <strong>{ROLE_NAMES[r]}</strong>
              {ROLE_HINTS[r]}
            </div>
          ))}
        </div>
      </section>

      <Dialog
        open={Boolean(confirmReset)}
        onClose={() => setConfirmReset(null)}
        title="Reset their authenticator?"
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmReset(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={() => void reset()}>
              Reset
            </button>
          </>
        }
      >
        <p>
          {confirmReset?.email} will be logged out and must set up a new authenticator app at their next login. Their old app
          and recovery codes stop working.
        </p>
      </Dialog>
    </>
  );
}

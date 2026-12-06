'use client';

import { Bell, History, LayoutGrid, Settings } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { price } from '@/lib/format';
import s from './product.module.css';

export { EXAMPLES, smsText, type ShownSignal } from '@/lib/examples';
import { EXAMPLES, smsText, type ShownSignal } from '@/lib/examples';

export function Levels({ x, size = 'md' }: { x: ShownSignal; size?: 'md' | 'lg' }) {
  return (
    <dl className={`${s.levels} ${size === 'lg' ? s.levelsLg : ''}`}>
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
        <dd className="num">1 : {x.riskReward}</dd>
      </div>
    </dl>
  );
}

export function SmsCard({ x, className = '' }: { x: ShownSignal; className?: string }) {
  return (
    <figure className={`${s.sms} ${className}`} aria-label="Signal as sent by SMS">
      <div className={s.smsHead}>
        <span className={s.smsIcon} aria-hidden>
          <Bell size={14} strokeWidth={2} />
        </span>
        <strong>AuralisAI</strong>
        <span className={s.smsTime}>now</span>
      </div>
      <p className={s.smsBody}>{smsText(x)}</p>
    </figure>
  );
}

/** A working miniature of the dashboard: pick a signal on the left, read it on the right. */
export function DashboardPreview({ className = '' }: { className?: string }) {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  const x = EXAMPLES[i]!;

  // Until the visitor takes over, the window walks through the signals by itself, only while it is on screen.
  useEffect(() => {
    const el = ref.current;
    if (!auto || !el || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let seen = true;
    const io = new IntersectionObserver(([e]) => (seen = Boolean(e?.isIntersecting)));
    io.observe(el);
    const id = setInterval(() => {
      if (seen && !document.hidden) setI(n => (n + 1) % EXAMPLES.length);
    }, 3200);
    return () => {
      clearInterval(id);
      io.disconnect();
    };
  }, [auto]);

  const pick = (n: number) => {
    setAuto(false);
    setI(n);
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const n = (i + (e.key === 'ArrowDown' ? 1 : EXAMPLES.length - 1)) % EXAMPLES.length;
    pick(n);
    ref.current?.querySelectorAll<HTMLButtonElement>('[data-row]')[n]?.focus();
  };

  return (
    <div ref={ref} className={`${s.window} ${className}`} onPointerEnter={() => setAuto(false)}>
      <div className={s.chrome} aria-hidden>
        <span />
        <span />
        <span />
        <em>auralis.thetradinghouracademy.live/dashboard</em>
      </div>
      <div className={s.app}>
        <aside className={s.side} aria-hidden>
          <div className={s.sideBrand}>
            <img src="/auralis.png" alt="" width={22} height={22} />
            <i className={s.lbl}>Auralis AI</i>
          </div>
          <span className={s.sideOn}>
            <LayoutGrid size={15} /> <i className={s.lbl}>Signals</i>
          </span>
          <span>
            <History size={15} /> <i className={s.lbl}>History</i>
          </span>
          <span>
            <Settings size={15} /> <i className={s.lbl}>Settings</i>
          </span>
          <span className={s.plan}>Premium</span>
        </aside>
        <div className={s.list}>
          <div className={s.listHead}>
            <strong>Latest signals</strong>
            <span className={s.example}>Example data</span>
          </div>
          <ul>
            {EXAMPLES.map((e, n) => (
              <li key={e.pair}>
                <button
                  type="button"
                  className={s.row}
                  aria-pressed={n === i}
                  data-row
                  onMouseEnter={() => pick(n)}
                  onFocus={() => pick(n)}
                  onClick={() => pick(n)}
                  onKeyDown={keys}
                >
                  <span className={`dir dir-${e.direction}`}>{e.direction}</span>
                  <span className={s.rowPair}>{e.pair}</span>
                  <span className={`num ${s.rowEntry}`}>{price(e.pair, e.entry)}</span>
                  <span className={`num ${s.rowTime}`}>{e.time}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div key={x.pair} className={`${s.detail} ${s.swap}`} aria-live="polite">
          <div className={s.detailHead}>
            <span className={`dir dir-${x.direction}`}>{x.direction}</span>
            <strong>{x.pair}</strong>
            <span className="pill pill-live">Live</span>
          </div>
          <Levels x={x} />
          <div className={s.conf}>
            <div className={s.confTop}>
              <span>Confidence</span>
              <span className="num">{x.confidence}%</span>
            </div>
            <div className={s.bar}>
              <span style={{ width: `${x.confidence}%` }} />
            </div>
          </div>
          <div className={s.reasons}>
            <span>Checked reasons</span>
            <ul>
              {x.reasons.map(r => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

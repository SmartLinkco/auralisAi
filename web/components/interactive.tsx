'use client';

import { Check, Copy, ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EXAMPLES } from '@/lib/examples';
import { price } from '@/lib/format';
import { EXNESS_URL, marketOpen, needsUsdJpy, nextCheck, sizeTrade } from '@/lib/trading';
import s from './interactive.module.css';

type Levels = { pair: string; direction: 'BUY' | 'SELL'; entry: number; stopLoss: number; takeProfit: number };

/* ---------- When the next signal check runs ---------- */

function useNow(stepMs = 1000) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), stepMs);
    return () => clearInterval(id);
  }, [stepMs]);
  return now;
}

const two = (n: number) => String(n).padStart(2, '0');

export function NextCheck({ className = '' }: { className?: string }) {
  const now = useNow();
  if (!now) return <p className={`${s.next} ${className}`} aria-hidden>&nbsp;</p>;
  const open = marketOpen(now);
  const at = nextCheck(now);
  const secs = Math.max(0, Math.round((at.getTime() - now.getTime()) / 1000));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const left = h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${two(m)}m` : `${two(m)}:${two(secs % 60)}`;
  return (
    <p className={`${s.next} ${className}`}>
      <span className={open ? s.dotOpen : s.dotClosed} aria-hidden />
      <span>{open ? 'Market open' : 'Market closed'}</span>
      <span className={s.sep} aria-hidden>·</span>
      <span>
        Next check in <span className="num">{left}</span>
      </span>
    </p>
  );
}

/* ---------- Size a trade ---------- */

const RISKS = [0.5, 1, 2];
const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function SizeCalc({ x, usdJpyHint, compact = false }: { x: Levels; usdJpyHint?: number; compact?: boolean }) {
  const [balance, setBalance] = useState('500');
  const [risk, setRisk] = useState(1);
  const [usdJpy, setUsdJpy] = useState(usdJpyHint ? String(usdJpyHint) : '');
  useEffect(() => {
    try {
      const b = localStorage.getItem('calcBalance');
      if (b) setBalance(b);
    } catch {
      /* private mode */
    }
  }, []);
  const setB = (v: string) => {
    setBalance(v);
    try {
      localStorage.setItem('calcBalance', v);
    } catch {
      /* private mode */
    }
  };
  const cross = needsUsdJpy(x.pair);
  const r = sizeTrade(x, Number(balance), risk, cross ? Number(usdJpy) : undefined);
  const id = x.pair.replace('/', '');

  return (
    <div className={`${s.calc} ${compact ? s.calcCompact : ''}`}>
      <div className={s.inputs}>
        <div className="field">
          <label htmlFor={`bal-${id}`}>Account balance (USD)</label>
          <input
            id={`bal-${id}`}
            className="input num"
            inputMode="decimal"
            value={balance}
            onChange={e => setB(e.target.value.replace(/[^\d.]/g, ''))}
          />
        </div>
        <fieldset className={s.risk}>
          <legend>Risk per trade</legend>
          <div className={s.seg}>
            {RISKS.map(v => (
              <label key={v}>
                <input type="radio" name={`risk-${id}`} checked={risk === v} onChange={() => setRisk(v)} />
                <span>{v}%</span>
              </label>
            ))}
          </div>
        </fieldset>
        {cross ? (
          <div className="field">
            <label htmlFor={`uj-${id}`}>USD/JPY today</label>
            <input
              id={`uj-${id}`}
              className="input num"
              inputMode="decimal"
              value={usdJpy}
              onChange={e => setUsdJpy(e.target.value.replace(/[^\d.]/g, ''))}
              aria-describedby={`uj-${id}-hint`}
            />
            <span id={`uj-${id}-hint`} className="hint">
              {x.pair} is priced in yen, so its pip value in dollars depends on USD/JPY. Check your broker.
            </span>
          </div>
        ) : null}
      </div>

      <div className={s.out} aria-live="polite">
        {!r ? (
          <p className="muted">Enter your balance{cross ? ' and today’s USD/JPY' : ''} to size this trade.</p>
        ) : r.lots === 0 ? (
          <p>
            <strong>Skip this one at {risk}%.</strong>{' '}
            <span className="muted">
              The smallest lot (0.01) would lose {usd(r.minLotLoss)} at the stop, more than your {usd(r.riskAmount)} limit.
            </span>
          </p>
        ) : (
          <>
            <div className={s.lots}>
              <span>Trade size</span>
              <strong className="num">{r.lots.toFixed(2)} lots</strong>
            </div>
            <dl className={s.facts}>
              <div>
                <dt>If the stop loss hits</dt>
                <dd className={`num ${s.loss}`}>−{usd(r.lossAtStop)}</dd>
              </div>
              <div>
                <dt>If take profit hits</dt>
                <dd className={`num ${s.gain}`}>+{usd(r.gainAtTarget)}</dd>
              </div>
              <div>
                <dt>Stop / target</dt>
                <dd className="num">
                  {r.stopPips} / {r.targetPips} pips
                </dd>
              </div>
            </dl>
          </>
        )}
        <p className={s.small}>Standard lots of 100,000 units, before spread and commission. Not advice.</p>
      </div>
    </div>
  );
}

/* ---------- Copy a signal's levels ---------- */

export function CopyLevels({ x }: { x: Levels }) {
  const [done, setDone] = useState(false);
  const text = `${x.direction} ${x.pair}\nEntry ${price(x.pair, x.entry)}\nStop loss ${price(x.pair, x.stopLoss)}\nTake profit ${price(x.pair, x.takeProfit)}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch {
      /* clipboard blocked: nothing to do */
    }
  };
  return (
    <button type="button" className="btn btn-secondary" onClick={copy}>
      {done ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
      {done ? 'Copied' : 'Copy levels'}
      <span className="sr-only" aria-live="polite">
        {done ? 'Levels copied' : ''}
      </span>
    </button>
  );
}

/* ---------- The broker: open a trading account ---------- */

export function ExnessButton({ label = 'Create a free Exness account', size = 'lg' }: { label?: string; size?: 'md' | 'lg' }) {
  return (
    <a className={`btn ${s.exnessBtn} ${size === 'lg' ? 'btn-lg' : ''}`} href={EXNESS_URL} target="_blank" rel="noopener sponsored">
      {label} <ExternalLink size={size === 'lg' ? 17 : 15} aria-hidden />
    </a>
  );
}

const VIDEO = 'https://d33vw3iu5hs0zi.cloudfront.net/media/exness_c76dfeb683.webm';

/** Exness promotion: the broker's own clip behind it, loaded only when on screen and when motion is welcome. */
export function BrokerBand({ id }: { id?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [play, setPlay] = useState(false);
  useEffect(() => {
    const el = ref.current;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches || conn?.saveData) return;
    const io = new IntersectionObserver(([e]) => e && setPlay(e.isIntersecting), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <section ref={ref} id={id} className={s.band} aria-labelledby="broker-h">
      {play ? <video className={s.video} src={VIDEO} autoPlay muted loop playsInline aria-hidden /> : null}
      <div className={s.bandInner}>
        <img className={s.logo} src="/exness.jpg" alt="Exness" width={120} height={76} />
        <h2 id="broker-h">No trading account yet? Open one in minutes.</h2>
        <p>
          Signals are placed at your own broker. We recommend Exness: free to open, with a demo account to practise every
          signal on before you use real money, and MT4, MT5 and a phone app to place trades.
        </p>
        <ol className={s.steps}>
          <li>
            <span className="num">1</span> Open a free account
          </li>
          <li>
            <span className="num">2</span> Practise on the demo
          </li>
          <li>
            <span className="num">3</span> Place the next Auralis signal
          </li>
        </ol>
        <div className={s.bandCtas}>
          <ExnessButton />
        </div>
        <p className={s.disclose}>Auralis AI may earn a commission if you open an account through this link. Trading carries risk.</p>
      </div>
    </section>
  );
}

/** The calculator on the home page, over the example signals. */
export function SizeDemo() {
  const [i, setI] = useState(0);
  const x = EXAMPLES[i]!;
  const usdJpy = EXAMPLES.find(e => e.pair === 'USD/JPY')?.entry;
  return (
    <div className={s.demo}>
      <div className={s.pick} role="radiogroup" aria-label="Example signal">
        {EXAMPLES.map((e, n) => (
          <button key={e.pair} type="button" role="radio" aria-checked={n === i} onClick={() => setI(n)}>
            <span className={`dir dir-${e.direction}`}>{e.direction}</span> {e.pair}
          </button>
        ))}
        <span className={s.example}>Example signals</span>
      </div>
      <SizeCalc key={x.pair} x={x} usdJpyHint={usdJpy} />
    </div>
  );
}

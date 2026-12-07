import { ArrowRight, Check, Mail, MessageSquareText, MonitorSmartphone } from 'lucide-react';
import Link from 'next/link';
import { Page } from '@/components/chrome';
import { BrokerBand, NextCheck, SizeDemo } from '@/components/interactive';
import { DashboardPreview, Levels, SmsCard } from '@/components/product';
import { EXAMPLES } from '@/lib/examples';
import { PRICE, ghs } from '@/lib/format';
import s from './home.module.css';

const PAIRS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'GBP/JPY', 'AUD/USD', 'USD/CAD', 'EUR/JPY', 'AUD/JPY'];

const CHECKS = [
  'Stop loss and take profit sit on the correct side of the entry',
  'The reward is at least as large as the risk (1 : 1 or better)',
  'At least three reasons confirmed against the price data, not taken on trust',
  'A confidence of 85 or more before it is published; shown capped at 95%'
];

export default function Home() {
  const lead = EXAMPLES[0]!;
  return (
    <Page>
      {/* ---------- Hero: the product itself ---------- */}
      <section className={s.hero}>
        <div className={`wrap ${s.heroCopy}`}>
          <h1>Forex signals, with every level checked.</h1>
          <p className="lede">
            Entry, stop loss and take profit from real market prices, checked by fixed rules, sent by SMS and email.
          </p>
          <div className={s.heroCtas}>
            <Link className="btn btn-primary btn-lg" href="/signup">
              Start free <ArrowRight size={17} aria-hidden />
            </Link>
            <Link className="btn btn-secondary btn-lg" href="/pricing">
              See Premium, GHS {ghs(PRICE.monthly)}/month
            </Link>
          </div>
          <p className={s.heroNote}>No card needed for the free plan.</p>
          <div className={s.heroLive}>
            <NextCheck />
            <a className={s.brokerLink} href="#broker">
              No trading account? Open one free <ArrowRight size={14} aria-hidden />
            </a>
          </div>
        </div>
        <div className={s.stage}>
          <div className={s.field} aria-hidden />
          <DashboardPreview className={s.dash} />
          <SmsCard x={lead} className={s.sms} />
        </div>
      </section>

      {/* ---------- Open a trading account ---------- */}
      <div className={`wrap ${s.brokerWrap}`}>
        <BrokerBand id="broker" />
      </div>

      {/* ---------- What a signal tells you ---------- */}
      <section id="signals" className={`wrap ${s.section}`}>
        <div className={s.anatomy}>
          <div className={s.anatomyCopy}>
            <h2>One signal tells you exactly what to place.</h2>
            <p className="lede">
              Every signal names the pair, the direction and three prices you can type straight into MT4, MT5 or your
              broker&rsquo;s app. Nothing to interpret.
            </p>
            <dl className={s.terms}>
              <div>
                <dt>Entry</dt>
                <dd>The price to open the trade at.</dd>
              </div>
              <div>
                <dt>Stop loss</dt>
                <dd>Where the trade closes if it goes wrong, so the loss is known before you start.</dd>
              </div>
              <div>
                <dt>Take profit</dt>
                <dd>Where the trade closes with the gain.</dd>
              </div>
              <div>
                <dt>Confidence</dt>
                <dd>How strongly the setup is confirmed. Never shown above 95%: no trade is certain.</dd>
              </div>
            </dl>
          </div>
          <div className={s.anatomyCard}>
            <div className={s.cardHead}>
              <span className={`dir dir-${lead.direction}`}>{lead.direction}</span>
              <strong>{lead.pair}</strong>
              <span className={`muted ${s.cardTime}`}>Today, {lead.time} UTC · example</span>
            </div>
            <Levels x={lead} size="lg" />
            <div className={s.cardFoot}>
              <span>
                Confidence <strong className="num">{lead.confidence}%</strong>
              </span>
              <span className={s.reasonList}>
                {lead.reasons.map(r => (
                  <span key={r}>
                    <Check size={14} aria-hidden /> {r}
                  </span>
                ))}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- How a signal is made ---------- */}
      <section className={s.band}>
        <div className={`wrap ${s.section}`}>
          <div className={s.sectionHead}>
            <h2>How a signal is made, every hour.</h2>
            <p className="lede">
              The same steps run five minutes past every hour while the forex market is open, Sunday 22:00 to Friday
              21:00 UTC.
            </p>
          </div>
          <ol className={s.timeline}>
            <li>
              <span className={`num ${s.clock}`}>:05</span>
              <div>
                <h3>Real prices in</h3>
                <p>
                  Hourly prices for eight pairs:{' '}
                  <span className={s.pairs}>
                    {PAIRS.map(p => (
                      <span key={p} className="num">
                        {p}
                      </span>
                    ))}
                  </span>
                </p>
              </div>
            </li>
            <li>
              <span className={`num ${s.clock}`}>:05</span>
              <div>
                <h3>Setups found</h3>
                <p>
                  The analysis reads market structure across the hourly, 4-hour and daily charts, and looks for order
                  blocks, liquidity sweeps and premium or discount zones. An AI model proposes the trade.
                </p>
              </div>
            </li>
            <li>
              <span className={`num ${s.clock}`}>:06</span>
              <div>
                <h3>Checked by fixed rules</h3>
                <p>The AI doesn&rsquo;t decide what gets sent. Code does, and a signal goes out only if:</p>
                <ul className={s.checks}>
                  {CHECKS.map(c => (
                    <li key={c}>
                      <Check size={16} aria-hidden /> {c}
                    </li>
                  ))}
                </ul>
              </div>
            </li>
            <li>
              <span className={`num ${s.clock}`}>:06</span>
              <div>
                <h3>Sent to you</h3>
                <p>By email straight away, and by SMS to Premium members. It appears in your dashboard at the same time.</p>
              </div>
            </li>
            <li>
              <span className={`num ${s.clock}`}>:35</span>
              <div>
                <h3>Outcome recorded</h3>
                <p>
                  Each open signal is checked against real prices. When the price reaches the stop loss or take profit,
                  the result and pips are recorded in your history. A signal still open after five days is marked
                  expired; one whose entry is never reached is marked not filled.
                </p>
              </div>
            </li>
          </ol>
        </div>
      </section>

      {/* ---------- Where it reaches you ---------- */}
      <section className={`wrap ${s.section}`}>
        <div className={s.sectionHead}>
          <h2>It reaches you where you are.</h2>
        </div>
        <div className={s.channels}>
          <div className={s.channel}>
            <MessageSquareText size={22} strokeWidth={1.7} aria-hidden />
            <h3>SMS</h3>
            <p>One text with all three prices, from sender AuralisAI. Premium.</p>
            <SmsCard x={lead} className={s.channelSms} />
          </div>
          <div className={s.channel}>
            <Mail size={22} strokeWidth={1.7} aria-hidden />
            <h3>Email</h3>
            <p>The full signal with its reasons. Free members get the first signal of each day; Premium gets every one.</p>
            <div className={s.mail}>
              <span className="muted">Subject</span>
              <strong>
                {lead.direction} {lead.pair}: new Auralis signal
              </strong>
              <span className="muted">From Auralis AI · {lead.time} UTC</span>
            </div>
          </div>
          <div className={s.channel}>
            <MonitorSmartphone size={22} strokeWidth={1.7} aria-hidden />
            <h3>Dashboard</h3>
            <p>Every signal you&rsquo;re entitled to, with its outcome once it closes, on your phone or laptop.</p>
            <Link className={s.inline} href="/login">
              Open your dashboard <ArrowRight size={15} aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      {/* ---------- Size a trade ---------- */}
      <section className={`wrap ${s.section}`} aria-labelledby="size-h">
        <div className={s.sectionHead}>
          <h2 id="size-h">Size it before you place it.</h2>
          <p className="lede">
            Pick a signal, enter your balance and how much you&rsquo;ll risk. You get the trade size that keeps a stop-out
            within that limit. The same calculator sits next to every signal in your dashboard.
          </p>
        </div>
        <SizeDemo />
      </section>

      {/* ---------- Plans ---------- */}
      <section className={`wrap ${s.section}`}>
        <div className={s.plans}>
          <div className={s.planCopy}>
            <h2>Start free. Upgrade when you want every signal.</h2>
            <p className="lede">Prices in cedis. Pay once by mobile money, or by card with automatic renewal.</p>
          </div>
          <div className={s.planRow}>
            <div className={s.plan}>
              <h3>Free</h3>
              <p className={s.planPrice}>
                <span className="price-num">GHS 0</span>
              </p>
              <ul>
                <li>First signal of each day, by email</li>
                <li>Trading tips</li>
                <li>Dashboard access</li>
              </ul>
              <Link className="btn btn-secondary btn-block" href="/signup">
                Start free
              </Link>
            </div>
            <div className={`${s.plan} ${s.planPremium}`}>
              <h3>Premium</h3>
              <p className={s.planPrice}>
                <span className="price-num">GHS {ghs(PRICE.monthly)}</span> <span className="muted">/ month</span>
              </p>
              <ul>
                <li>Every signal, as soon as it&rsquo;s found</li>
                <li>SMS and email</li>
                <li>Full history with outcomes</li>
              </ul>
              <Link className="btn btn-primary btn-block" href="/pricing">
                Choose Premium
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Close ---------- */}
      <section className={`wrap ${s.close}`}>
        <h2>See the next signal for yourself.</h2>
        <p className="lede">Create a free account in a minute. You&rsquo;ll get the first signal of each day by email.</p>
        <Link className="btn btn-primary btn-lg" href="/signup">
          Start free <ArrowRight size={17} aria-hidden />
        </Link>
      </section>
    </Page>
  );
}

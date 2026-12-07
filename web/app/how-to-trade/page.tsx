import { Check, ExternalLink, X } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Page } from '@/components/chrome';
import { Levels } from '@/components/product';
import type { ShownSignal } from '@/lib/examples';
import s from './guide.module.css';

export const metadata: Metadata = {
  title: 'How to trade a signal',
  description: 'Read an Auralis AI signal, place it at your broker with the right stop loss and position size, and manage the risk.',
  alternates: { canonical: '/how-to-trade' }
};

const SECTIONS = [
  ['reading', 'Reading a signal'],
  ['pips', 'Pips'],
  ['placing', 'Placing the trade'],
  ['sizing', 'Position size'],
  ['risk', 'Risk rules'],
  ['habits', 'Good habits'],
  ['mistakes', 'Common mistakes']
] as const;

const EXAMPLE: ShownSignal = {
  pair: 'EUR/USD', direction: 'BUY', entry: 1.0845, stopLoss: 1.0825, takeProfit: 1.0895, confidence: 88, riskReward: 2.5, time: '09:05', reasons: []
};

export default function Guide() {
  return (
    <Page>
      <header className={`wrap page-head`}>
        <h1>How to trade a signal</h1>
        <p className="lede">
          What each part of a signal means, how to place it at your broker, and how to size it so one loss never hurts your
          account.
        </p>
      </header>

      <div className={`wrap ${s.layout}`}>
        <nav className={s.toc} aria-label="On this page">
          <p>On this page</p>
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`}>
              {label}
            </a>
          ))}
        </nav>

        <article className={`prose ${s.body}`}>
          <section id="reading">
            <h2>Reading a signal</h2>
            <p>Every signal gives you the pair, the direction and three prices. This is an example:</p>
            <figure className={s.example}>
              <figcaption>
                <span className="dir dir-BUY">BUY</span> <strong>EUR/USD</strong> <span className="muted">· example</span>
              </figcaption>
              <Levels x={EXAMPLE} />
            </figure>
            <ul>
              <li><strong>Pair (EUR/USD):</strong> you&rsquo;re trading the euro against the US dollar.</li>
              <li><strong>Direction (BUY):</strong> the setup expects EUR to rise against USD.</li>
              <li><strong>Entry (1.08450):</strong> open the trade at or near this price.</li>
              <li><strong>Stop loss (1.08250):</strong> your broker closes the trade here if it goes wrong: a 20-pip loss.</li>
              <li><strong>Take profit (1.08950):</strong> your broker closes the trade here with the gain: 50 pips.</li>
              <li><strong>Risk : reward (1 : 2.5):</strong> you risk 20 pips to aim for 50. Every signal is at least 1 : 1.</li>
              <li>
                <strong>Confidence:</strong> how strongly the setup is confirmed. A signal needs 85 to be published and is never
                shown above 95%. It is not a win rate.
              </li>
            </ul>
            <p>
              <strong>Free</strong> members get the first signal of each day by email. <strong>Premium</strong> members get every
              signal as soon as it&rsquo;s found, by email and SMS.
            </p>
          </section>

          <section id="pips">
            <h2>Pips</h2>
            <p>A pip is the standard unit of price movement:</p>
            <ul>
              <li>Most pairs (EUR/USD, GBP/USD, AUD/USD, USD/CAD): 1 pip = 0.0001.</li>
              <li>Yen pairs (USD/JPY, EUR/JPY, GBP/JPY, AUD/JPY): 1 pip = 0.01.</li>
            </ul>
            <p>What a pip is worth in money depends on your trade size and your account currency; your broker shows it.</p>
          </section>

          <section id="placing">
            <h2>Placing the trade</h2>
            <ol className={s.steps}>
              <li>
                <strong>Have a trading account.</strong> Signals are placed at your own broker. If you don&rsquo;t have one,
                practise on a demo account first.
              </li>
              <li><strong>Open the signal</strong> from your email, SMS or dashboard.</li>
              <li><strong>Open your platform</strong> (MetaTrader 4 or 5, or your broker&rsquo;s app) and find the exact pair.</li>
              <li>
                <strong>Compare the current price with the entry.</strong> Close to it: place a market order. Further away: place a
                pending order (buy limit or sell limit) at the entry price.
              </li>
              <li><strong>Set the stop loss</strong> to the exact price in the signal. Never skip this.</li>
              <li><strong>Set the take profit</strong> to the exact price in the signal.</li>
              <li><strong>Size the trade</strong> so the stop loss costs 1&ndash;2% of your balance at most (below).</li>
              <li><strong>Check every value, then place the order.</strong> The stop loss and take profit now manage it for you.</li>
            </ol>
            <div className={s.note}>
              <p>
                <strong>How long a signal stays open.</strong> A signal stays open until the price reaches its stop loss or take
                profit; after five days it is marked expired. If the price doesn&rsquo;t reach the entry within 24 trading hours,
                the signal is marked not filled and isn&rsquo;t counted as a win or a loss. If the price has already moved well
                away from the entry before you place it, skip it and wait for the next one rather than chasing the market.
              </p>
            </div>
          </section>

          <section id="sizing">
            <h2>Position size</h2>
            <p>Size every trade from the stop loss, so a loss is always the same small share of your account:</p>
            <p className={s.formula}>
              Position size = (Balance &times; Risk %) &divide; (Stop loss in pips &times; Pip value)
            </p>
            <p>
              Example: a $1,000 account risking 2% is $20. With a 20-pip stop loss and a pip value of $1 (0.1 lot on EUR/USD),
              that is $20 &divide; (20 &times; $1) = <strong>0.1 lot</strong>.
            </p>
          </section>

          <section id="risk">
            <h2>Risk rules</h2>
            <ul>
              <li><strong>Risk 1&ndash;2% per trade at most.</strong> On $1,000, that&rsquo;s $10&ndash;20.</li>
              <li><strong>Always set the stop loss</strong> from the signal.</li>
              <li><strong>Never move the stop loss further away</strong> hoping the trade comes back.</li>
              <li><strong>Go easy on leverage.</strong> It magnifies losses as much as gains.</li>
              <li><strong>Beginners: one trade at a time</strong> until you&rsquo;re comfortable.</li>
            </ul>
            <div className={s.warn}>
              <p>
                Trading forex carries a high risk of loss and isn&rsquo;t suitable for everyone. Past results don&rsquo;t
                guarantee future results, and signals can and do lose. Only trade money you can afford to lose.{' '}
                <Link href="/risk-disclaimer">Read the risk disclaimer</Link>.
              </p>
            </div>
          </section>

          <section id="habits">
            <h2>Good habits</h2>
            <div className={s.dodont}>
              <div>
                <h3>Do</h3>
                <ul>
                  {[
                    'Place the signal exactly as given',
                    'Set stop loss and take profit straight away',
                    'Keep a journal of every trade',
                    'Check the economic calendar for big news',
                    'Start on a demo account if you are new',
                    'Review your trades each week'
                  ].map(t => (
                    <li key={t}>
                      <Check size={16} aria-hidden className={s.yes} /> {t}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3>Don&rsquo;t</h3>
                <ul>
                  {[
                    'Change the entry, stop loss or take profit',
                    'Remove the stop loss to "give it room"',
                    'Trade bigger after a losing streak',
                    'Put your whole balance on one trade',
                    'Force trades when there is no signal',
                    'Trade when tired or upset'
                  ].map(t => (
                    <li key={t}>
                      <X size={16} aria-hidden className={s.no} /> {t}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          <section id="mistakes">
            <h2>Common mistakes</h2>
            <h3>Moving or removing the stop loss</h3>
            <p>
              It turns a small, planned loss into a large one. If the stop loss is hit, accept it and wait for the next signal.
            </p>
            <h3>Trading bigger to win losses back</h3>
            <p>Revenge trading can empty an account in one trade. Keep to 1&ndash;2% whatever happened before.</p>
            <h3>Changing the signal</h3>
            <p>The levels and the risk : reward are worked out together. If you disagree with a signal, skip it.</p>
            <h3>Trading through big news</h3>
            <p>
              Releases like US jobs figures (NFP), inflation (CPI) and interest-rate decisions can jump the price past your stop.
              Avoid opening trades in the 15 minutes either side.
            </p>
            <h3>The three-loss rule</h3>
            <p>Losing runs are normal. After three losses in a row, stop for the day and review before trading again.</p>
          </section>

          <section className={s.broker}>
            <p>
              <strong>No trading account yet?</strong> We recommend Exness, with a free demo account to practise on.{' '}
              <span className="muted">We may earn a commission through this link.</span>
            </p>
            <a className="btn btn-secondary" href="https://one.exnessonelink.com/a/vm3i9ej567" target="_blank" rel="noopener sponsored">
              Open an Exness account <ExternalLink size={15} aria-hidden />
            </a>
          </section>
        </article>
      </div>
    </Page>
  );
}

# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js (decided 2026-12-05, plan item P4-01), TypeScript, deployed on Vercel Hobby next to the existing API. The API stays as it is: Hono at `/api/v2` (`api/v2/index.ts`, rewrite `/api/v2/:path*`), Neon via Drizzle, session cookie `auralis_session`. The frontend only talks to `/api/v2`; it never decides plan or payment state.

## Users

Forex traders in Ghana and wider Africa, with mixed experience: beginners learning to act on a signal, and experienced traders who want ready-made setups. Many check signals on a laptop beside MT4/MT5; many others on a phone, where the email or SMS alert lands. They pay in Ghana cedis, mostly by mobile money.

Second audience: businesses (brokers, prop firms, trading educators) evaluating a white-label signal feed or API through the Enterprise page.

## Product Purpose

Auralis AI publishes forex trade signals (pair, direction, entry, stop loss, take profit, confidence) found by an automated Smart Money Concepts analysis of real hourly prices, checked by fixed rules before publication, and delivered by email, SMS and the dashboard. Success: a trader can see a signal quickly, understand it, act on it at their own broker, and later see how it turned out.

## Positioning

Signals are produced from real market data with stop loss and take profit validated by code, and every signal's outcome is recorded from real prices by the Outcome Tracker (TP hit, SL hit, expired, signed pips). The product is built for Ghana: GHS pricing, mobile money, SMS.

## Operating Context

- Free plan: tips plus the first trade signal of each UTC day, by email; dashboard access.
- Premium: every signal as soon as it is found, email + SMS. GHS 299/month or GHS 2,870.40/year. Mobile money is one payment that does not renew (extendable); card renews via a Paystack plan.
- Login is by emailed 6-digit code, no passwords. Signup from the pricing page, then code, then (Premium) Paystack checkout; Premium appears after Paystack's webhook.
- Dashboard: latest signals, history with outcomes, settings (phone, email/SMS preferences), cancel or extend, delete account.
- Broker referral: Exness affiliate link (the site recommends Exness for opening a trading account).
- Signal job runs hourly at :05; the outcome tracker at :35. No signals while forex is closed (Fri 21:00 – Sun 22:00 UTC).

## Capabilities and Constraints

- Pages to carry over: home, pricing, login, dashboard, how-to-trade, enterprise, terms, privacy, risk disclaimer.
- Legal identity: Auralis AI, support@thetradinghouracademy.live, Accra, Ghana. Legal pages are filled and must stay accurate to the payment and SMS behaviour.
- Confidence shown is capped at 95%; only code-verified factors are listed.
- Not financial advice: risk disclaimer must stay reachable and stated near signals.
- Undecided: public track-record page (P2-10) is built later and stays private until there are several weeks of results (owner, 2026-12-06). No win rate or performance figure may be shown publicly until then.

## Brand Commitments

- Name "Auralis AI" and the logo (`assets/images/auralis.png`, `assets/images/favicon.svg`) are kept.
- Everything else (colours, typefaces, layout, imagery) is free to redesign (owner, 2026-12-06). The current dark navy / cyan / gold glow look is evidence, not a constraint.

## Evidence on Hand

- Real: the signal schema and live signals from the API; outcomes from the tracker once signals close; prices and plan terms above; Exness promo video and image (`exness.jpg`, remote webm).
- Absent, must not be fabricated: partner or client logos, testimonials, user counts ("hundreds/thousands of traders"), win rates, accuracy figures. The Enterprise "Trusted by Leading Financial Institutions Across Africa" section with "Partner 1–4" placeholders is removed (owner, 2026-12-06); the same applies to "Trusted by Traders Across Africa", "Trusted by our community" and "join hundreds/thousands of traders" lines.

## Product Principles

1. Truth over persuasion: show what the system actually did; never claim performance it hasn't recorded.
2. A signal must be readable at a glance and safe to act on: levels, direction and risk are unambiguous.
3. Built for Ghana first: cedis, mobile money, SMS, slow connections and mid-range phones.
4. The server decides access and payment state; the interface reflects it.

## Accessibility & Inclusion

WCAG 2.2 AA on key pages (contrast, keyboard-usable dialogs, visible focus), and Lighthouse mobile performance 90+ (Phase 4 gate). Mid-range Android phones on mobile data are a primary target.

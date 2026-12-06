---
version: 1
slug: "web-app-page-tsx"
primary_target: "web/app/page.tsx"
related_targets: ["index.html"]
---

# Home page (Auralis AI)

Mode: Persuade. Target: the home route of the Next.js site (`web/app/page.tsx`); its system carries to pricing, login, dashboard, how-to-trade, enterprise and the legal pages.

Audience and job: forex traders in Ghana and wider Africa, mixed experience, laptop beside MT4/MT5 or phone. They decide whether to start free or go Premium (GHS 299/month, mobile money).
Proof on hand: the real product (dashboard, signal levels, SMS format). No testimonials, user counts, partner logos or win rates (PRODUCT.md). Track record stays private.
Action: Start free (signup), See Premium.
Owner choices (2026-12-06): Stripe/Mercury-like premium feel; the dashboard itself is the hero; light AND dark themes (system preference plus a switch).

## Direction contract

THESIS: The product proves itself: the working dashboard, with a real signal's levels, floats on one colour field taken from the Auralis logo. Refuses the category default of a dark neon chart hero with glowing candlesticks and claimed win rates.

OWN-WORLD: Near-white ground (#f7f8fc) with deep navy ink (#0d1330) in light; deep navy ground (#0a0f24) with white ink in dark. One rich field, cyan #33c9ef through periwinkle #5f7cf2 to violet #7d5cf0, from the logo, used once per page as a large rounded field behind product surfaces, never on text or buttons. White product surfaces with soft layered shadow; hairline borders; pill buttons in navy ink (light) or white (dark). Geist for type, Geist Mono for prices with tabular numerals. BUY green, SELL red only as semantic labels.

STORY: The visitor sees exactly what they get (a signal with entry, stop loss, take profit, confidence, as it appears in the dashboard and by SMS), understands how it is made and checked, sees the price in cedis and mobile money, and starts free.

FIRST VIEWPORT: Slim nav (logo, Signals, Pricing, How to trade, Enterprise, theme switch, Log in, Start free). Top left: headline about 72-80px, two-line subcopy, Start free (primary) and See Premium, GHS 299 (secondary). From the centre to the right edge and below the fold line: the gradient field with rounded top-left corner; on it a large dashboard window (sidebar, latest signals list, the selected signal's levels) with depth; in front of it, overlapping the field's left edge, the signal SMS card from sender AuralisAI.

FORM: Grounded direction "Aurora" (owner-pinned after two re-rolls; safer register, round 1). seed:2cd891aa82d0b28c

Signature interaction: on load the dashboard settles into place and the SMS card slides up as if just delivered; hovering a signal row in the hero dashboard switches the levels panel and the SMS text to that signal. Motion: one orchestrated entrance, 300-500ms ease-out, none under prefers-reduced-motion.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
